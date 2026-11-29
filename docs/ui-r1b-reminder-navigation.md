# UI-R1B — Reminder presentation and navigation continuity
Review 1 correction, following UI-R1A account isolation. No production data or migration changes.

- The existing R072 status view can return a previous occurrence's show_at alongside waiting_for_arrival. Do not display that date as the next alarm. Arrival, condition-waiting and paused rows use explicit state-based descriptions. Pending, scheduled and snoozed rows label their actual timestamps, include year, and sort using finite times; missing/invalid timestamps show an unavailable state.
- Keep owner isolation, completion-day bounds and existing status groups. Reject responses exceeding the documented 500-row summary cap rather than showing a partial total. Explain that non-completion groups include future dates.
- Posting a claim selects Channel and updates the remembered Daily destination, so switching away and back returns to Channel.
- Add desktop navigation landmark and bounded main/header layout. Extend the actual runtime's synthetic browser test for 320/390/820/1200 CSS-pixel viewports, navigation, reminder editor/folders, settings, claim return path, and summary failure/recovery. Existing Contracts and reminder tests retained.
- No database changes, location semantics changes, new alarm engine, or backup/recovery work. Headless browser checks are not physical-device or hosted database acceptance.
