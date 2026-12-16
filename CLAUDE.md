# timOR — CLAUDE.md

## What this app is
A private two-person couples accountability tracker for Riham and Omar. They don't talk to each other until both have completed 7 hours of focused work for the day. The app shows both people's task lists, live timers, progress toward 7 hours, and a sleep status toggle.

## Stack
- **Next.js 16 (App Router)** — TypeScript, Tailwind CSS
- **Supabase** — PostgreSQL + real-time WebSocket subscriptions
- **Vercel** — deployment
- **lucide-react** — icons
- **date-fns** — date formatting
- **@dnd-kit/sortable** — drag-and-drop task reordering

## Running locally
```bash
npm run dev        # starts at localhost:3000
npx tsc --noEmit   # type check (run before committing)
```

Requires `.env.local` with:
```
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
```

## Project structure
```
app/
  page.tsx           # root page: split-screen layout + identity modal + logo refresh
  layout.tsx         # sets title "timOR", full-height body
  globals.css        # warm stone background, no dark mode

components/
  UserPanel.tsx      # one side of the split screen per user
                     # owns: task fetching, real-time subscriptions, 8s polling fallback,
                     #       sleep toggle, date navigation, actualSeconds calculation
  TaskCard.tsx       # individual task card with play/stop timer, action menu (done/edit/delete)
  AddTaskModal.tsx   # create + edit modal (pass existingTask prop for edit mode)
  ProgressBar.tsx    # dual bar: estimated (lighter) vs actual (solid), ticks every second
  SleepToggle.tsx    # sleep switch + "last updated X ago" label
  HalloweenDecor.tsx # seasonal bats/ghosts/moon/cobwebs (renders nothing out of season);
                     # also exports CornerWebs
  AutumnDecor.tsx    # Sep/Nov falling leaves, pumpkin + latte corner; exports LeafWreath
  NoteWidget.tsx     # Instagram-style note bubble: one note per user, persists until deleted,
                     # owner can add/edit/delete inline, non-owner sees read-only

lib/
  supabase.ts        # single Supabase client instance
  utils.ts           # GOAL_MINUTES=420, minutesToDisplay, secondsToDisplay,
                     # getElapsedSeconds, formatSleepTimestamp, formatDateLabel, todayString
  cardMatch.ts       # "same card" matching (normalized title + fuzzy description),
                     # topCommonCards (quick-pick ranking), findCardStyle
  season.ts          # detectSeason / applySeason / isHalloween / isAutumn (stamps <html data-season>),
                     # getPaletteSeason / paletteSeasonForDate (card-color seasons)
  cardStyles.ts      # SEASON_PALETTES (seasonal card colors), resolveColor, getCardLook for TaskCard

types/
  index.ts           # UserId, User, Task interfaces
```

## Database schema (Supabase)
Two tables. RLS enabled with allow-all policies (URL is the secret).

**`users`** — 2 rows only, never created/deleted
| column | type |
|---|---|
| id | text PK (`'riham'` or `'omar'`) |
| sleep_status | boolean |
| sleep_updated_at | timestamptz |
| note | text (nullable) |
| note_created_at | timestamptz (nullable) |

**`tasks`**
| column | type | notes |
|---|---|---|
| id | uuid PK | auto |
| user_id | text FK | `'riham'` or `'omar'` |
| date | date | `YYYY-MM-DD` |
| title | text | |
| description | text | nullable |
| estimated_minutes | integer | user's estimate |
| actual_seconds | integer | tracked time in **seconds** (not minutes!) |
| timer_started_at | timestamptz | null when stopped |
| is_complete | boolean | |
| sort_order | integer | display order; default 0 |
| created_at | timestamptz | auto |
| start_time / end_time | time | optional scheduled slot (nullable); see Scheduled time range |

**`card_styles`** — a saved card look, unique on `(user_id, title_key, desc_key)`
| column | type | notes |
|---|---|---|
| id | uuid PK | auto |
| user_id | text FK | |
| title_key / desc_key | text | `normalizeText()` of title / description |
| color | text | `'slot-N'` into the current season's palette (`'none'` = default; legacy names map via `LEGACY_SLOT`) |
| pattern | text | retired; always `'plain'` |
| updated_at | timestamptz | |

> ⚠️ The column is `actual_seconds` (stores seconds, NOT minutes). It was renamed from `actual_minutes` early in development.

Real-time is enabled via:
```sql
alter publication supabase_realtime add table users;
alter publication supabase_realtime add table tasks;
```

## Key design decisions

### Tabs (removed)
Tabs and due dates were removed from the UI. The `tabs` table and the `tasks.tab_id` / `due_date` columns still exist (Omar's old class tabs are kept), but the app only reads and writes main-list tasks (`tab_id is null`) and always inserts `tab_id: null, due_date: null`.

### Identity
No auth. On first visit a modal asks "Who are you?" — Riham or Omar. Choice saved to `sessionStorage` key `timor_user` (session-only, not persisted across browser restarts). Either user can view both panels but can only interact with their own side.

### Time tracking
- `actual_seconds` stores accumulated tracked time in **seconds**
- When stopping a timer: `actual_seconds += elapsed seconds` (not minutes, preserves sub-minute time)
- When marking done: `actual_seconds` is NOT inflated — the progress bar formula decides the credit for completed tasks
- Only ONE timer can run at a time per panel; starting a new timer auto-stops the previous one

### Progress bar formula (in UserPanel)
```ts
// Completed tasks: credit tracked time, or the estimate if nothing was tracked
//   (completedCreditSeconds in lib/utils.ts — also used by TaskCard + CalendarModal)
// Incomplete tasks: credit actual tracked + live elapsed
const actualSeconds = tasks.reduce((sum, t) => {
  if (t.is_complete) return sum + completedCreditSeconds(t)
  const elapsed = t.timer_started_at ? Math.floor((now - new Date(t.timer_started_at).getTime()) / 1000) : 0
  return sum + t.actual_seconds + elapsed
}, 0)
```

This means:
- Finishing faster than estimated credits only the tracked time (6h estimate, 4h tracked → 4h)
- Marking done with no tracked time at all gives full estimated-time credit
- Unmarking restores the real tracked time (no data loss)

### Notes
Instagram-style notes live in the `users` table (`note`, `note_created_at`). A note persists until the owner explicitly deletes it — there is no time-based expiry. Only the owner can write/edit/delete their note; both users can read each other's. The existing `users` real-time subscription propagates note changes with no extra wiring. Clicking the bubble opens an inline edit; the × button outside deletes it.

Max note length is 80 characters (enforced in `NoteWidget`).

### Common cards & card looks
- **Quick pick:** the New Task modal shows up to 5 "usual cards", the most frequent repeated cards from the user's last 30 days (`topCommonCards`). Two tasks are the same card when their titles normalize equal and their descriptions are near-identical (`descSimilar`: equal, every word of one appears in the other, or word Jaccard ≥ 0.6). Tapping one prefills title, latest description and latest duration.
- **Card looks:** any card can get a color from the **Edit** modal ("Card Preview"; hidden in New Task to keep it uncluttered). Patterns were retired (the `pattern` column stays, always written `'plain'`). Colors come from a **seasonal palette** (`SEASON_PALETTES` in `lib/cardStyles.ts`), chosen by the season of the **viewed** date (`paletteSeasonForDate(selectedDate)` in `lib/season.ts`, so browsing to Dec 31 shows winter): Spring Mar 21–Jun 20, Summer Jun 21–Sep 22, Fall Sep 23–Dec 20, Winter Dec 21–Mar 20. A saved look stores a slot id (`'slot-N'`), not a hex. Every palette has 7 colors and **the same index is the same color family in every season** (0 red, 1 orange/brown, 2 gold, 3 green, 4 teal, 5 blue, 6 accent; seasons missing a family use a light neutral there). So on the solstice a fall Rust card becomes winter Berry. The family table is in a comment above `SEASON_PALETTES`. Keep new colors in family order. Old named ids (`teal`, `lavender`…) map to slots via `LEGACY_SLOT`. Cards render as a soft tint plus a solid left stripe (inline `color-mix` styles; pale colors get a stronger wash and a darker stripe). Preview another season with `?palette=winter|spring|summer|fall`. A look is stored in `card_styles` by normalized title + description, not on the task, so every past and future matching card renders the same. `findCardStyle` tries an exact key match first, then the most recently updated fuzzy match. **Time text** (numbers, `am`/`pm`) is ignored when comparing descriptions (`coreWords`), so moving a time into the time field doesn't split a card. **Saving a color syncs it** to every same-card row (`sameCardStyles`), and choosing no color clears them all. Choosing no color deletes the style row matched by the current text. Editing a card's title/description keeps its color: the modal falls back to the pre-edit look and `saveLook` re-saves it under the new text (the old row stays for other cards with the old text). UserPanel fetches the styles, subscribes to them in real time and passes `cardStyle` to `TaskCard`.

### Scheduled time range
- Optional **From/To** `<input type="time">` fields on New/Edit Task (`tasks.start_time` / `end_time`).
- Setting both auto-fills the estimated duration, rounded **up** to 15 minutes (`rangeMinutes` + `roundUpToQuarter` in `lib/utils.ts`; overnight ranges wrap).
- The card shows `formatTimeRange` after the estimate. Usual cards and Copy to day carry the times.
- The form only sends the time columns when a range is involved (so saving still works before the SQL migration).
- In Work History, a ranged task marked done without a timer is placed in its real slot (`slotOnDate`), and the planned slot draws as a dashed outline.

### Work History
- Every timer run of **60s or more** is stored in `work_sessions` (`task_id`, `user_id`, `started_at`, `ended_at`, `seconds`; cascades on task delete). It's written by `logWorkSession` (`lib/workSessions.ts`), which is called from all 5 stop paths: TaskCard `stopTimer`; UserPanel `handleStartTimer` (stopping others), `handleMarkDone`, `handleStopStale`, and the on-mount stale cleanup (capped at `endOfDayMs`).
- **Marked done without a timer** (`actual_seconds === 0`): `logMarkedDone` stores a `kind: 'marked_done'` row spanning the estimate and ending when it was marked done. It's shown striped, and `clearMarkedDone` removes it on un-mark.
- **No duplicates:** `logWorkSession` skips a run already logged (same `task_id` + `started_at`, kind `timer`) and `logMarkedDone` skips if a marked-done row exists. Stop paths clear `timer_started_at` **before** logging, so the 3s poll can't bring back a "running" card that gets stopped twice. The modal also hides old duplicate rows.
- `WorkHistoryModal` shows a timeline zoomed to the worked hours (first start's hour → the hour after the last end, within 6 AM→6 AM) plus a session list and total, with a live "running" session.
- **Editing (owner only, `canEdit`):** click a timeline block or list row to open an inline editor. Every edit also changes `tasks.actual_seconds` by the same amount, read fresh from the DB:
  - **Timer chunk:** change start/end (`updateWorkSession`) or delete it (`deleteWorkSession`).
  - **Running chunk:** "Stop at" (`stopTimerAt`, a conditional update matched on `timer_started_at`).
  - **Marked-done chunk:** saving times converts it to `kind: 'timer'` and adds that tracked time. These can't be deleted.
  - Times map onto the chunk's 6 AM→6 AM work day (`timeOnWorkDay`), and edits can't overlap other chunks or be in the future. `onChanged` bumps UserPanel's `fetchKey`.
- **Opened from:**
  - the owner's ⋯ menu ("Work History")
  - a history button on the owner's completed and past-day cards
  - a read-only history button on the partner's cards
- It's mounted at the UserPanel root.

### Landing page night mode
When **both** users' `sleep_status` is true, the "Who are you?" screen (`IdentityModal` in `app/page.tsx`) switches to night mode, matching a sleeping panel: a dark rose→indigo→sky gradient, the shared `STARS_STYLE` overlay (`lib/nightSky.ts`), a dark glass card, a moon icon and a "both asleep" pill. In October it also gets the harvest moon and the night bats from `HalloweenDecor`. It's purely visual and reacts live to the sleep pills via `useSleepUsers`. Sleep status itself is never changed automatically.

### Seasonal theme: Harvest (September + November)
- `detectSeason` returns `'autumn'` for September and November (October stays Halloween). Preview it with `?season=autumn`.
- **Colors:** `html[data-season="autumn"]` in `globals.css` remaps rose to a berry scale built around #8D2830 (pinned at shade 500, Rihamie) and sky to a slate-blue scale around #335C67 (Omarie), plus a warm cream `--background` (#FFF4E6).
- **Font:** Cinzel (`--font-autumn`, a free Gilmore Girls–style lookalike) for the logo (`seasonal-heading` + `logo-or`).
- **Extras:**
  - `AutumnDecor`: falling 🍁🍂 leaves (`leaf-fall` keyframes).
  - `LeafWreath`: an open-bottom wreath around the landing logo.
  - The heart becomes 🍂.
  - **Spiced Maroon #4E2028** (deliberately darker/dustier than Rihamie's #8D2830):
    - **Landing:** fills the backdrop (`.seasonal-backdrop`, awake only). On it the card goes near-solid cream (`.landing-card`) and the glows turn warm amber (`.landing-blob`).
    - **Dashboard:** the page sits on a 10px maroon frame (`.dashboard-shell`, rounded header/main corners). Panels turn warm parchment fading into ~7% maroon (`.seasonal-panel`, awake only), The header and dividers keep their normal light lines.
  - `ProgressBar`'s fill becomes a pumpkin: orange ribbed skin plus a CSS stem and leaf riding the leading edge (emerald still wins at the goal), with a 🥧 goal marker.
  - The empty list reads "Grab a latte and add a task 🍂".

### Seasonal theme: Winter (Dec 1 – Mar 20)
- `detectSeason` returns `'winter'` from Dec 1 to Mar 20 (preview with `?season=winter`); `isWinter()` gates decorations. The winter *card colors* still start Dec 21.
- **Identities:** rose remaps to **mulled wine #7A1F3D** (Rihamie) and sky to **evergreen #2E5E4E** (Omarie), each pinned at shade 500.
- **Font:** Cinzel logo, shared with autumn (`seasonal-heading` + `logo-or`). The heart becomes ❄️.
- **Scene (`WinterDecor`):** glittery pastel snow hills (SVG gradients plus a glitter dot pattern), glitter and line-drawn pines, and falling snow (`snow-fall` keyframes, per-flake `--drift`).
  - **Day** (white sky) while awake.
  - **Night** while asleep: a navy sky via `.seasonal-night` on sleeping panels and on the both-asleep landing, moonlit hills, white snow and the existing stars.
- **Frame:** the dashboard keeps the Pine #27363F frame (`--frame` CSS variables shared with autumn). The awake landing backdrop is a light snowy sky.

### Seasonal theme (Halloween)
- **When:** all of October, automatically (`detectSeason` in `lib/season.ts`). `app/page.tsx` calls `applySeason` in its hydration effect before the first render, which stamps `<html data-season="halloween">`. Preview any time with `?season=halloween`, or force it off with `?season=off`; the choice sticks for the tab via sessionStorage.
- **Colors:** `globals.css` redefines `--color-rose-*` with purple values (Rihamie = witch purple) and `--color-sky-*` with orange values (Omarie = pumpkin orange) under `html[data-season="halloween"]`, plus a cream `--background`. Tailwind v4 utilities read these variables, so no component class names change. The asleep night turns deep purple / ember automatically.
- **Font:** Henny Penny loads in `layout.tsx` as `--font-spooky`. While the season is active it applies only to the logo: the "tim" text (`seasonal-heading`) and the "OR" badge (`logo-or`, which is serif the rest of the year). The user names stay in the normal font.
- **Extras:**
  - `HalloweenDecor`: bats and ghosts, a moon when asleep, and cobwebs in the panel corners.
  - The heart logo becomes 🎃.
  - `ProgressBar` gets candy-corn stripes and a 🎃 goal marker that lights up at 7h.
  - SPECCIALS confetti uses `CANDY_COLORS`.
  - The empty task list shows a 👻.
- **Adding another season:** extend `Season`/`detectSeason`, add an `html[data-season="..."]` block in `globals.css`, and gate decorations on a matching helper.

### Real-time strategy
UserPanel uses Supabase `postgres_changes` subscriptions for both `tasks` and `users` tables. Additionally, a `fetchKey` state increments every 8 seconds to poll as a fallback (in case real-time lags or the subscription drops). Task adds/edits also bump `fetchKey` via `onTaskAdded` callback.

### Date navigation
Both panels share a single `selectedDate` state in `page.tsx`. Navigating dates in either panel moves both. Past dates are read-only (no add/timer/complete). Logo click does `window.location.reload()`.

## Common tasks

**Add a new field to tasks:** update `types/index.ts`, update the Supabase schema, update `AddTaskModal` insert/update, update `TaskCard` display.

**Task ordering:** Tasks are fetched ordered by `is_complete asc, sort_order asc, created_at asc` so incomplete tasks always appear above completed ones. Each group (incomplete / completed) has its own `DndContext` so drag handles (GripVertical) reorder within the group only. On drop, `sort_order` is renumbered 0..n for that group and persisted. Starting a timer bumps that task to `sort_order = 0` within the incomplete group. Marking a task done moves it to the bottom of the completed group; un-marking moves it to the bottom of the incomplete group.

**Color identity:** Rihamie = rose throughout (progress bar `bg-rose-300`, ring, buttons). Omarie = sky throughout (`bg-sky-400`, ring, buttons). Both share amber (≥75% progress) and emerald (goal reached) milestone colors. Always write full literal class names (no `` `text-${color}-400` ``), since Tailwind can't detect dynamically built classes. During the Halloween season, rose/sky are remapped to purple/orange via CSS variables (see Seasonal theme).

**Change the 7-hour goal:** edit `GOAL_MINUTES` in `lib/utils.ts`.

**Add a third user:** update `UserId` type in `types/index.ts`, seed a third row in `users`, add a third `<UserPanel>` in `page.tsx`, update the identity modal.

**Deploy changes:**
```bash
npx tsc --noEmit   # check types first
git add <files> && git commit -m "description"
npx vercel         # or push to GitHub if connected
```
Then add env vars in Vercel dashboard if first deploy: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
