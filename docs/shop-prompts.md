# Shop prompts (R077)

"Shopped here? Add it to Cost" is a phone notification. Akatsuki sends it when you have been at one place for 5 minutes, so you can log a purchase in Cost while you still remember it.

## The flow

1. **The stay is already tracked.** OwnTracks posts fixes to `akatsuki-ping`, which feeds `akatsuki_ping()`. That function opens a stay in `akatsuki_visits` after `dwell_s` (4 minutes). Nothing new tracks you: no new location source, no extra GPS, and `dwell_s` is unchanged.
2. **A per-minute check, not a trigger.** `pg_cron` job `akatsuki-shop-prompt` runs `akatsuki_shop_prompt_sweep()` every minute. It looks at open stays and prompts once per stay when all of these hold:
   - the stay is at least the minimum length (default 5 minutes);
   - it is still open;
   - it began less than 2 hours ago, so old stays caught up after a backlog stay silent;
   - its place class is not excluded (home, office and transit by default; a stay at an unsaved place does prompt);
   - it is outside your quiet hours.

   Two devices on the same stay send one prompt.
3. **Push only.** The sweep adds a broadcast with category `cost.shop_prompt`. `akatsuki-broadcast-push` sends it with:
   - title "Shopped here? Add it to Cost";
   - body = the place's name, or "You've been here 5 minutes";
   - the stored Cost link.

   Shop prompts never show the overlay that covers every app. They also stay out of the reminder lists, the 📣 panel's Archive and Activity, and Today. After 3 hours an unopened prompt expires by itself.
4. **Tap → Cost.** The link is `…/Cost_management/?ak=shop_prompt&device=<device>&since=<stay start, UTC>`. Cost uses the device and the start time to find the stay in `akatsuki_visits_recent`, so you can pick the shop and branch. The database refuses any other address for this column.

Why a per-minute check and not a trigger on visit writes: with OwnTracks in a battery-saving mode, the phone may send no fix at the 5-minute mark. A trigger would wait for the next fix, sometimes 15 minutes later. The check uses the clock instead. Visit writes never run prompt code. A failure on one stay is logged as a WARNING, and the next stay is still checked.

## What is stored

| Where | What |
| --- | --- |
| `akatsuki_shop_prompt_settings` | One row per person: on/off, minimum stay, quiet hours, time zone, excluded place classes. |
| `akatsuki_broadcasts` (category `cost.shop_prompt`) | The prompt: title, place name or "You've been here N minutes", the Cost link, the stay's device and start time, and the expiry. No coordinates and no raw fixes. Rows older than 30 days are deleted. |
| `akatsuki_tasks` | One shared "Shop prompts (Cost)" task per person, which all prompts point to. |

Nothing other apps read gains coordinates. `akatsuki_where_now` and `akatsuki_visits_recent` are unchanged. The Cost link carries only the device name and the stay's start time.

## Turning it off

- **Hub:** open **Settings → Shop prompts**, tap **Off**, then **Save shop prompts**. You can also raise the minimum stay, set quiet hours, or add Café or Out to "Never prompt at".
- **SQL Editor (everyone, immediately):** `select cron.unschedule('akatsuki-shop-prompt');` stops all new prompts. To bring it back, run `sql/akatsuki_shop_prompt_R077.sql` again.
- **Phone:** in Android's notification settings for the hub (Chrome/PWA), turn off notifications. This also silences every other broadcast.

## Battery

Shop prompts add no location work on the phone. Battery use depends only on OwnTracks' monitoring mode. To check it, open OwnTracks and look at the mode shown on the map screen; the exact names may differ by version.
- **Significant** changes saves the most battery. Fixes can be several minutes apart, so a prompt may arrive a little after the 5-minute mark.
- **Move** mode reports often and costs much more battery. You don't need it for shop prompts.
