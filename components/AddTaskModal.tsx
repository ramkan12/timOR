'use client'

import { useEffect, useState } from 'react'
import { X, Sparkles } from 'lucide-react'
import { format, parseISO, subDays } from 'date-fns'
import { supabase } from '@/lib/supabase'
import { CardStyle, Task, UserId } from '@/types'
import { todayString, minutesToDisplay, rangeMinutes, roundUpToQuarter } from '@/lib/utils'
import { CommonCard, findCardStyle, normalizeText, sameCardStyles, topCommonCards } from '@/lib/cardMatch'
import { CardLookChoice, PLAIN_LOOK, SEASON_LABELS, currentPalette, getCardLook, isPlainLook, normalizeColorId, slotId } from '@/lib/cardStyles'
import { paletteSeasonForDate } from '@/lib/season'

interface Props {
  userId: UserId
  date: string
  sortOrder?: number
  onClose: () => void
  onTaskAdded?: () => void
  existingTask?: Task
}

const HOUR_OPTIONS = Array.from({ length: 8 }, (_, i) => i)
const MINUTE_OPTIONS = [0, 15, 30, 45]
const COMMON_WINDOW_DAYS = 30

// Usual-card tile order: the longest-text cards move to the end, which is the wider bottom row
function tileOrder(cards: CommonCard[]): CommonCard[] {
  const bottomCount = Math.max(0, cards.length - 3)
  if (bottomCount === 0) return cards
  const textLength = (c: CommonCard) => c.title.length + (c.description?.length ?? 0)
  const longest = new Set([...cards].sort((a, b) => textLength(b) - textLength(a)).slice(0, bottomCount))
  return [...cards.filter(c => !longest.has(c)), ...cards.filter(c => longest.has(c))]
}

export default function AddTaskModal({ userId, date, sortOrder = 0, onClose, onTaskAdded, existingTask }: Props) {
  const isEditing = !!existingTask

  const [title, setTitle] = useState(existingTask?.title ?? '')
  const [description, setDescription] = useState(existingTask?.description ?? '')
  const [hours, setHours] = useState(existingTask ? Math.floor(existingTask.estimated_minutes / 60) : 1)
  const [minutes, setMinutes] = useState(existingTask ? existingTask.estimated_minutes % 60 : 0)
  // Optional scheduled slot ("HH:MM"); setting both auto-fills the duration
  const [startTime, setStartTime] = useState(existingTask?.start_time?.slice(0, 5) ?? '')
  const [endTime, setEndTime] = useState(existingTask?.end_time?.slice(0, 5) ?? '')
  const [rangeHint, setRangeHint] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [styles, setStyles] = useState<CardStyle[]>([])
  const [commonCards, setCommonCards] = useState<CommonCard[]>([])
  // null = follow whatever look is already saved for this title + description
  const [customLook, setCustomLook] = useState<CardLookChoice | null>(null)

  useEffect(() => {
    supabase.from('card_styles').select('*').eq('user_id', userId)
      .then(({ data }) => { if (data) setStyles(data as CardStyle[]) })
  }, [userId])

  useEffect(() => {
    if (isEditing) return
    const since = format(subDays(parseISO(todayString()), COMMON_WINDOW_DAYS), 'yyyy-MM-dd')
    supabase.from('tasks')
      .select('*') // '*' so start/end time come along once those columns exist
      .eq('user_id', userId)
      .gte('date', since)
      .then(({ data }) => { if (data) setCommonCards(topCommonCards(data)) })
  }, [userId, isEditing])

  // A look is keyed by title + description, so renaming a card would lose its color.
  // While editing, fall back to the look the card had before the edit and carry it over on save.
  const matchedNow = findCardStyle(styles, title, description)
  const originalStyle = existingTask ? findCardStyle(styles, existingTask.title, existingTask.description) : undefined
  const savedStyle = matchedNow ?? originalStyle
  const look: CardLookChoice = customLook ?? savedStyle ?? PLAIN_LOOK
  // Palette of the day being viewed, so editing on Dec 31 shows winter colors
  const paletteSeason = paletteSeasonForDate(date)
  const previewLook = getCardLook(look, false, paletteSeason)
  const selectedColor = normalizeColorId(look.color, paletteSeason)
  const palette = currentPalette(paletteSeason)
  const seasonInfo = SEASON_LABELS[paletteSeason]

  function updateRange(start: string, end: string) {
    setStartTime(start)
    setEndTime(end)
    if (!start || !end) { setRangeHint(''); return }
    const exact = rangeMinutes(start, end)
    if (exact === 0) { setRangeHint(''); return }
    const rounded = roundUpToQuarter(exact)
    setHours(Math.floor(rounded / 60))
    setMinutes(rounded % 60)
    setRangeHint(exact === rounded
      ? `Duration set from time · ${minutesToDisplay(rounded)}`
      : `Duration set from time · ${minutesToDisplay(exact)} → ${minutesToDisplay(rounded)}`)
  }

  function applyCommonCard(card: CommonCard) {
    setTitle(card.title)
    setDescription(card.description ?? '')
    setHours(Math.min(Math.floor(card.estimated_minutes / 60), HOUR_OPTIONS[HOUR_OPTIONS.length - 1]))
    setMinutes(MINUTE_OPTIONS.includes(card.estimated_minutes % 60) ? card.estimated_minutes % 60 : 0)
    setStartTime(card.start_time?.slice(0, 5) ?? '')
    setEndTime(card.end_time?.slice(0, 5) ?? '')
    setRangeHint('')
    setCustomLook(null)
    setError('')
  }

  async function saveLook() {
    // Nothing picked: still carry the old color over if the edit changed the title/description
    const lookToSave = customLook ?? (!matchedNow && originalStyle ? { color: originalStyle.color } : null)
    if (!lookToSave) return
    // Every saved row for this same card (same title, near-identical description), so all
    // copies of it, including the usual-card tiles, always share one color
    const family = sameCardStyles(styles, title, description)
    if (isPlainLook(lookToSave)) {
      if (family.length) await supabase.from('card_styles').delete().in('id', family.map(f => f.id))
      return
    }
    await supabase.from('card_styles').upsert({
      user_id: userId,
      title_key: normalizeText(title),
      desc_key: normalizeText(description),
      color: lookToSave.color,
      pattern: 'plain', // patterns were retired; column kept for old rows
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,title_key,desc_key' })
    const others = family.filter(f => f.color !== lookToSave.color)
    if (others.length) {
      await supabase.from('card_styles')
        .update({ color: lookToSave.color, updated_at: new Date().toISOString() })
        .in('id', others.map(f => f.id))
    }
  }

  const estimatedMinutes = hours * 60 + minutes

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim()) { setError('Title is required'); return }
    if (estimatedMinutes === 0) { setError('Please set an estimated duration'); return }
    if (!!startTime !== !!endTime) { setError('Add both times or clear them'); return }
    if (startTime && startTime === endTime) { setError('Start and end time can’t be the same'); return }

    setSaving(true)

    const fields = {
      title: title.trim(),
      description: description.trim() || null,
      estimated_minutes: estimatedMinutes,
      // Only send the time columns when a range is involved, so saving still works on a
      // database that hasn't added start_time / end_time yet
      ...(startTime || endTime || existingTask?.start_time
        ? { start_time: startTime || null, end_time: endTime || null }
        : {}),
    }

    const { error: dbError } = isEditing
      ? await supabase.from('tasks').update(fields).eq('id', existingTask!.id)
      : await supabase.from('tasks').insert({
          user_id: userId,
          date,
          tab_id: null,
          due_date: null,
          ...fields,
          actual_seconds: 0,
          timer_started_at: null,
          is_complete: false,
          sort_order: sortOrder,
        })

    if (dbError) {
      setError('Failed to save. Please try again.')
      setSaving(false)
    } else {
      await saveLook()
      onTaskAdded?.()
      onClose()
    }
  }

  const btnClass = userId === 'riham'
    ? 'bg-rose-500 hover:bg-rose-600 text-white'
    : 'bg-sky-500 hover:bg-sky-600 text-white'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm p-4">
      <div className="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-100">
          <h2 className="font-semibold text-stone-800">{isEditing ? 'Edit Task' : 'New Task'}</h2>
          <button onClick={onClose} className="text-stone-400 hover:text-stone-600 transition-colors">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {!isEditing && commonCards.length > 0 && (
            <div>
              <label className="flex items-center gap-1 text-xs font-medium text-stone-600 mb-1.5">
                <Sparkles size={12} className="text-amber-400" />
                Your usual cards
              </label>
              {/* Tiles: 3 across on top, the rest (2) share the wider second row.
                  The longest-text cards go in that wider row so they can be read in full. */}
              <div className="grid grid-cols-6 gap-1.5">
                {tileOrder(commonCards).map((card, i) => {
                  const cardLook = getCardLook(findCardStyle(styles, card.title, card.description), false, paletteSeason)
                  const topRow = Math.min(commonCards.length, 3)
                  const span = i < 3
                    ? (topRow === 1 ? 'col-span-6' : topRow === 2 ? 'col-span-3' : 'col-span-2')
                    : (commonCards.length - 3 === 1 ? 'col-span-6' : 'col-span-3')
                  return (
                    <button
                      key={`${card.title}|${card.description ?? ''}`}
                      type="button"
                      onClick={() => applyCommonCard(card)}
                      style={cardLook?.style}
                      title={[card.title, card.description].filter(Boolean).join(' · ')}
                      className={`${span} flex min-h-[3.25rem] flex-col overflow-hidden text-left rounded-xl border px-2.5 py-2 transition-all hover:shadow-md hover:-translate-y-px ${cardLook?.className ?? 'bg-white border-stone-200'}`}
                    >
                      <span className="line-clamp-2 text-xs font-semibold leading-snug text-stone-800 [overflow-wrap:anywhere]">{card.title}</span>
                      {card.description && (
                        <span className={`mt-0.5 ${i < 3 ? 'line-clamp-2' : 'line-clamp-3'} text-[10.5px] leading-snug text-stone-500`}>{card.description.replace(/\s+/g, ' ')}</span>
                      )}
                      <span className="mt-auto pt-1 text-[10px] font-medium text-stone-400">{minutesToDisplay(card.estimated_minutes)}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-stone-600 mb-1.5">Title</label>
            <input
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="e.g. Studying or Working on project"
              className="w-full rounded-lg border border-stone-200 px-3 py-2 text-base sm:text-sm text-stone-800 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-stone-300"
              autoFocus
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-stone-600 mb-1.5">
              Description <span className="text-stone-400 font-normal">(optional)</span>
            </label>
            <textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Add any details..."
              rows={2}
              className="w-full rounded-lg border border-stone-200 px-3 py-2 text-base sm:text-sm text-stone-800 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-stone-300 resize-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-stone-600 mb-1.5">
              Time <span className="text-stone-400 font-normal">(optional)</span>
            </label>
            <div className="flex items-center gap-2">
              <input type="time" value={startTime} onChange={e => updateRange(e.target.value, endTime)} aria-label="Start time" className="w-full rounded-lg border border-stone-200 px-3 py-2 text-base sm:text-sm text-stone-800 focus:outline-none focus:ring-2 focus:ring-stone-300" />
              <span className="text-xs text-stone-400">to</span>
              <input type="time" value={endTime} onChange={e => updateRange(startTime, e.target.value)} aria-label="End time" className="w-full rounded-lg border border-stone-200 px-3 py-2 text-base sm:text-sm text-stone-800 focus:outline-none focus:ring-2 focus:ring-stone-300" />
              {(startTime || endTime) && (
                <button type="button" onClick={() => updateRange('', '')} title="Clear time" className="p-2 rounded-lg text-stone-400 hover:text-stone-600 hover:bg-stone-100 transition-colors">
                  <X size={14} />
                </button>
              )}
            </div>
            {rangeHint && <p className="mt-1 text-[11px] text-stone-400">{rangeHint}</p>}
          </div>

          <div>
            <label className="block text-xs font-medium text-stone-600 mb-1.5">Estimated duration</label>
            <div className="flex gap-2">
              <select
                value={hours}
                onChange={e => setHours(Number(e.target.value))}
                className="flex-1 rounded-lg border border-stone-200 px-3 py-2 text-base sm:text-sm text-stone-800 focus:outline-none focus:ring-2 focus:ring-stone-300"
              >
                {HOUR_OPTIONS.map(h => (
                  <option key={h} value={h}>{h}h</option>
                ))}
              </select>
              <select
                value={minutes}
                onChange={e => setMinutes(Number(e.target.value))}
                className="flex-1 rounded-lg border border-stone-200 px-3 py-2 text-base sm:text-sm text-stone-800 focus:outline-none focus:ring-2 focus:ring-stone-300"
              >
                {MINUTE_OPTIONS.map(m => (
                  <option key={m} value={m}>{m}m</option>
                ))}
              </select>
            </div>
          </div>

          {/* Card look is only adjustable when editing — keeps New Task uncluttered */}
          {isEditing && (
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1.5">
                Card Preview
              </label>
              <p className="mb-2 text-[11px] text-stone-400">
                {seasonInfo.emoji} {seasonInfo.label} colors
              </p>
              <div className="flex flex-wrap gap-2 mb-2">
                <button
                  type="button"
                  title="No color"
                  onClick={() => setCustomLook(PLAIN_LOOK)}
                  className={`h-6 w-6 rounded-full border border-stone-300 bg-white transition-transform hover:scale-110 ${selectedColor === 'none' ? 'ring-2 ring-offset-2 ring-stone-500' : ''}`}
                />
                {palette.map((c, i) => (
                  <button
                    key={c.hex}
                    type="button"
                    title={c.name}
                    onClick={() => setCustomLook({ color: slotId(i) })}
                    style={{ backgroundColor: c.hex }}
                    className={`h-6 w-6 rounded-full border border-black/10 transition-transform hover:scale-110 ${selectedColor === slotId(i) ? 'ring-2 ring-offset-2 ring-stone-500' : ''}`}
                  />
                ))}
              </div>
              <div
                style={previewLook?.style}
                className={`rounded-xl border p-3 shadow-sm ${previewLook?.className ?? 'bg-white border-stone-200'}`}
              >
                <p className="text-sm font-medium text-stone-800 truncate">{title.trim() || 'Preview'}</p>
                {description.trim() && <p className="text-xs text-stone-500 truncate">{description.trim()}</p>}
              </div>
            </div>
          )}

          {error && <p className="text-xs text-red-500">{error}</p>}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-lg border border-stone-200 py-2 text-sm font-medium text-stone-600 hover:bg-stone-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className={`flex-1 rounded-lg py-2 text-sm font-semibold transition-colors ${btnClass} disabled:opacity-60`}
            >
              {saving ? 'Saving...' : isEditing ? 'Save Changes' : 'Add Task'}
            </button>
          </div>
        </form>
      </div>

    </div>
  )
}
