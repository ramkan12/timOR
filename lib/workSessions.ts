import { supabase } from '@/lib/supabase'
import { Task, WorkSession } from '@/types'
import { slotOnDate } from '@/lib/utils'

// Timer runs shorter than this are treated as accidental taps and not recorded.
export const MIN_SESSION_SECONDS = 60

// Record one finished timer run for Work History. Call this wherever a running timer is
// stopped, with the same end time used for actual_seconds. Always awaited (lazy query gotcha).
export async function logWorkSession(task: Pick<Task, 'id' | 'user_id' | 'timer_started_at'>, endedAtMs: number = Date.now()) {
  if (!task.timer_started_at) return
  const startedAtMs = new Date(task.timer_started_at).getTime()
  const seconds = Math.floor((endedAtMs - startedAtMs) / 1000)
  if (seconds < MIN_SESSION_SECONDS) return
  const startedAt = new Date(startedAtMs).toISOString()
  // Idempotent: a run is identified by its task + start. A second stop of the same run
  // (double click, or polling briefly restoring the running state) must not log it twice.
  const { data: existing } = await supabase.from('work_sessions').select('id')
    .eq('task_id', task.id).eq('kind', 'timer').eq('started_at', startedAt).limit(1)
  if (existing && existing.length > 0) return
  await supabase.from('work_sessions').insert({
    task_id: task.id,
    user_id: task.user_id,
    started_at: startedAt,
    ended_at: new Date(endedAtMs).toISOString(),
    seconds,
  })
}

// Marked done with no tracked time: progress credits the full estimate (completedCreditSeconds),
// so Work History shows that estimate as a block ending at the moment it was marked done.
// With a scheduled time range, the entry is placed in that real slot on the task's day instead.
export async function logMarkedDone(task: Pick<Task, 'id' | 'user_id' | 'estimated_minutes' | 'date' | 'start_time' | 'end_time'>, markedAtMs: number = Date.now()) {
  const slot = task.start_time && task.end_time ? slotOnDate(task.date, task.start_time, task.end_time) : null
  const endMs = slot ? slot.endMs : markedAtMs
  const seconds = slot ? Math.round((slot.endMs - slot.startMs) / 1000) : task.estimated_minutes * 60
  if (seconds <= 0) return
  const { data: existing } = await supabase.from('work_sessions').select('id')
    .eq('task_id', task.id).eq('kind', 'marked_done').limit(1)
  if (existing && existing.length > 0) return
  await supabase.from('work_sessions').insert({
    task_id: task.id,
    user_id: task.user_id,
    started_at: new Date(endMs - seconds * 1000).toISOString(),
    ended_at: new Date(endMs).toISOString(),
    seconds,
    kind: 'marked_done',
  })
}

// Un-marking a task drops its marked-done entry (credit goes back to the real tracked time).
export async function clearMarkedDone(taskId: string) {
  await supabase.from('work_sessions').delete().eq('task_id', taskId).eq('kind', 'marked_done')
}

// ── Editing history (Work History modal, owner only) ─────────────────────────────────
// Tracked time lives in tasks.actual_seconds, so every edit applies the same change there,
// read fresh from the DB (local state may be a poll behind).

async function addTrackedSeconds(taskId: string, deltaSeconds: number) {
  const { data } = await supabase.from('tasks').select('actual_seconds').eq('id', taskId).single()
  if (!data) return
  const next = Math.max(0, (data as { actual_seconds: number }).actual_seconds + deltaSeconds)
  await supabase.from('tasks').update({ actual_seconds: next }).eq('id', taskId)
}

// Move a chunk's start/end. A marked-done (striped) chunk becomes a real tracked chunk,
// so progress credits the corrected time instead of the estimate.
export async function updateWorkSession(session: WorkSession, startMs: number, endMs: number) {
  const seconds = Math.round((endMs - startMs) / 1000)
  const wasMarkedDone = session.kind === 'marked_done'
  const { error } = await supabase.from('work_sessions').update({
    started_at: new Date(startMs).toISOString(),
    ended_at: new Date(endMs).toISOString(),
    seconds,
    kind: 'timer',
  }).eq('id', session.id)
  if (error) throw error
  await addTrackedSeconds(session.task_id, wasMarkedDone ? seconds : seconds - session.seconds)
}

// Remove a timer chunk and take its time back off the task.
export async function deleteWorkSession(session: WorkSession) {
  const { error } = await supabase.from('work_sessions').delete().eq('id', session.id)
  if (error) throw error
  if (session.kind === 'timer') await addTrackedSeconds(session.task_id, -session.seconds)
}

// Stop a running timer as if stop had been pressed at endMs (e.g. it was left running).
// Conditional on the same run still running, so it can never double-count or double-log.
export async function stopTimerAt(task: Pick<Task, 'id' | 'user_id' | 'timer_started_at'>, endMs: number) {
  if (!task.timer_started_at) return
  const { data: fresh } = await supabase.from('tasks').select('actual_seconds, timer_started_at').eq('id', task.id).single()
  if (!fresh || !fresh.timer_started_at) return
  const elapsed = Math.max(0, Math.floor((endMs - new Date(fresh.timer_started_at).getTime()) / 1000))
  const { data: changed } = await supabase.from('tasks')
    .update({ timer_started_at: null, actual_seconds: fresh.actual_seconds + elapsed })
    .eq('id', task.id).eq('timer_started_at', fresh.timer_started_at)
    .select('id')
  if (changed && changed.length > 0) await logWorkSession({ ...task, timer_started_at: fresh.timer_started_at }, endMs)
}
