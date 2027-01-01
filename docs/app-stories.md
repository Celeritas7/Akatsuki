# App stories (R089)

Why each app exists, in the owner's words. **Read the story before building or changing an app.** Open it from the Hub's app tree → an app → Story, or read it in the database:

```sql
select version, body, created_at from akatsuki_app_story_current where app_key = 'astrocyte';
```

Rules the database enforces: versions are only added, never edited or deleted; each new version is the previous text unchanged plus a dated addition; a save needs the exact result that was previewed; only the owner can read or add.

Anyone adding for the owner (a chat included) must call `akatsuki_story_preview(app, added)`, show the current text, the addition and the result, and call `akatsuki_story_add(app, added, next_version, result)` only after the owner approves.

Story text is private. It never goes in this public repository. Copies: nightly in `akatsuki_backup` (30 days, same database) and the file from "Download story".
