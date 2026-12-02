export type UserId = 'riham' | 'omar'

export interface User {
  id: UserId
  sleep_status: boolean
  sleep_updated_at: string
  note: string | null
  note_created_at: string | null
  note_reaction: string | null
  note_reaction_by: string | null
}

export interface UserNote {
  id: string
  user_id: UserId
  date: string
  content: string
  created_at: string
  note_reaction: string | null
  note_reaction_by: string | null
}

export interface SpeccialsEntry {
  id: string
  user_id: UserId
  date: string
  category_index: number
  content: string
  created_at: string
}

export interface Task {
  id: string
  user_id: UserId
  date: string // YYYY-MM-DD
  title: string
  description: string | null
  estimated_minutes: number
  actual_seconds: number
  timer_started_at: string | null
  is_complete: boolean
  sort_order: number
  created_at: string
  tab_id: string | null // legacy (tabs were removed); always null for new tasks
  due_date: string | null // legacy (tabs were removed); always null for new tasks
  start_time: string | null // optional scheduled slot, 'HH:MM:SS' (Postgres time)
  end_time: string | null
}

// A saved look for a card, remembered by normalized title + description so every
// matching card (past and future) renders the same way.
export interface CardStyle {
  id: string
  user_id: UserId
  title_key: string
  desc_key: string
  color: string
  pattern: string
  updated_at: string
}

// One continuous timer run on a task (only runs of 60s+ are stored)
export interface WorkSession {
  id: string
  task_id: string
  user_id: UserId
  started_at: string
  ended_at: string
  seconds: number
  kind: 'timer' | 'marked_done' // marked_done = finished without a timer; the estimate placed just before marking
}
