# R092 — Holidays tracker

`holidays.html`, linked from Today and Hub, displays Japan's official national
holidays and statutory days off by year. It preserves the Cabinet Office's
Japanese labels and adds display-only English translations. It never infers
holiday dates, company closures, or personal leave.

## Source and freshness

Japan Cabinet Office: https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html
CSV: https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv

The source is the published government CSV, including substitute holidays and
days between national holidays. The January 2027 publication covers through
2027; the official page says 2028 is due in February 2027. Unpublished years are
shown explicitly, not as an empty, successfully downloaded calendar.

The Edge Function decodes Shift-JIS (or UTF-8), validates every source date/name,
filters the requested year, and writes one complete snapshot atomically. Bad
responses, missing years and failed writes leave old data intact. Authenticated
refreshes reuse a shared snapshot younger than seven days. Opening a year reads
shared storage and refreshes if missing/stale; the button checks the same shared
freshness rule. No cron job or paid provider is introduced.

## Shared data boundary

`public.akatsuki_holiday_sets` has primary key `(country_code, year)` and columns
`source`, `source_url`, `fetched_at`, `holidays` (JSON array). Each holiday has
`date` (YYYY-MM-DD), `name` (English display translation or original label),
`local_name` (original Japanese), `country_code`, `kind: national`.

Dates are date-only values: consumers must not convert them from midnight UTC.
Original `休日` stays as `休日`, displayed as “Public holiday”; the CSV does not
say whether that row is a substitute or a between-holidays day, so we do not
invent that distinction.

Only service_role can write. Signed-in users/apps can read this deliberately
shared public information. Anonymous clients cannot read the table. There are
no private/user-owned records in this table and no changes to existing grants,
contracts, reminders, or account data. The refresh function validates the JWT
via Auth.getUser before accessing storage or contacting the fixed source URL.
No caller-supplied URLs or holiday rows are accepted.

Each device caches public snapshots under `akatsuki.public-holidays.v1.JP.YEAR`.
The Holidays page and its modules are in the service-worker shell and have a
specific offline-navigation path. The hub's existing online-only startup policy
is unchanged. An offline first visit without a downloaded year shows an honest
empty/offline message. Browser storage can still be evicted by the OS.

## Deployment — requires owner approval

1. Review/apply `sql/akatsuki_holidays_R092.sql` to General_apps. It only creates
   the dedicated table, grants and select policy; no existing records are changed.
2. Deploy `supabase/functions/akatsuki-holidays` with `--no-verify-jwt`. The handler
   verifies user JWTs itself, matching the existing gateway pattern. It uses the
   platform's existing SUPABASE_URL and service-role/secret-key environment.
3. Merge the PR to publish the page on GitHub Pages. The build bump refreshes
   the cached assets. No Vercel deployment is required.
4. Signed in, open Holidays and refresh 2027. Confirm the source, original names,
   and the March 22 statutory day off. Check 2026 includes May 6 and September 22.
   Open 2028: until published it must say the official year is unavailable.
5. Reopen the Holidays URL offline on the actual iPad/Android device and verify
   the downloaded year remains visible.

The migration and function were prepared, not applied/deployed by this change.
Calendar and other consuming apps are not changed or connected by this PR.
A later consumer integration can read the shared snapshot with its existing
Supabase session, subject to that app's established contract/access workflow.

## Validation

Run `node --test tests/holidays.test.cjs tests/holidays-browser.test.cjs` with
Playwright and Chromium available (`CHROMIUM_PATH` supports an explicit binary).
The existing UI regression workflow discovers these tests automatically.
Tests cover CSV validation, dates, untranslated names, duplicate elimination,
authentication, invalid requests, freshness reuse, provider/storage failure,
unpublished years, cached-data validation, year-selection races, sign-out,
missing setup, offline data display, and 320/390/1200px layouts.
The browser suite uses a synthetic backend and makes no production writes.
Live migration, live Edge Function deployment and physical-device acceptance
must be reported separately from these isolated checks.
