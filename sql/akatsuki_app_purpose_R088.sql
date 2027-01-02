-- R088 · What each app is for, on the Hub's app tree.
-- Adds two text columns to akatsuki_app_plan (R075): the purpose you write for each app, and how it links to your other apps.
-- The table's owner-only rules already cover them. Nothing else changes. Run once in the Supabase SQL Editor. Safe to re-run.
alter table public.akatsuki_app_plan
  add column if not exists purpose    text check (char_length(purpose) <= 1000),
  add column if not exists links_note text check (char_length(links_note) <= 1000);
comment on column public.akatsuki_app_plan.purpose is 'R088 — what the app is for, in the owner''s words. Read this to decide which app a task or idea belongs to.';
comment on column public.akatsuki_app_plan.links_note is 'R088 — how the app links to the owner''s other apps, in the owner''s words.';
notify pgrst, 'reload schema';

-- Check: expect two rows, purpose and links_note.
select column_name, data_type from information_schema.columns
 where table_schema = 'public' and table_name = 'akatsuki_app_plan' and column_name in ('purpose', 'links_note');
