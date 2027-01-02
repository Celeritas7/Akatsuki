# Habit checklist (R087)

`habits.html` (Today → Habit checklist) puts every app's habits on one sheet, for one day or a whole week, to print and tick by hand. Ticks are not stored.

**Set up:** run `sql/akatsuki_habits_R087.sql` once in the Supabase SQL Editor. It loads the first 25 lines.

**Where habits come from**
- Astrocyte: read live from `astrocyte_items`. Astrocyte sends nothing.
- Typed on the page: saved in `akatsuki_habits`.
- Any other app, once it has habits: call this when a habit is made, renamed or switched off (`p_active: false`).

```js
await supabase.rpc('akatsuki_habit_put', { p_app: 'sukkiri', p_source_id: habit.id, p_title: habit.name,
  p_cadence: 'daily' /* weekly | note */, p_slot: 'morning' /* day | evening | any */, p_active: true });
```

A typed line for the same app with the same words becomes the app's own, so nothing is listed twice. "Remove from list" is the owner's choice and an app cannot undo it. A new app id needs a display name in `APPS` in `js/akatsuki-habits.js`.

**Tests:** `node tests/habits-browser.test.cjs`; `tests/habits.sql` (rollback-only).
