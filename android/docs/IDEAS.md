# Ideas, not built yet

## Fast tracking outside saved places

Requested on 2 January 2027, after a short shopping trip left no stay.

**Wanted**
- At a saved place (home, office, station): check rarely. Waiting there needs no close tracking.
- On leaving a saved place: check every 30-60 seconds, including while stopped in a shop.
- Back at a saved place: check rarely again.
- No manual step needed. Automatic tracking stays.

**What the app does today**
- Saved places exist ("Save this place").
- It checks often only while it thinks you are moving. After "still after" minutes it goes back to the slower "still" timing, also away from saved places.
- Noticing that you left depends on the motion sensor or the next timed fix.

**What would change**
- Outside every saved place, keep the fast timing instead of falling back to "still".
- Notice leaving sooner. Options to test on the phone: Android proximity alerts, or shorter checks at saved places.

**To check first**
- The log shows no "Movement noticed" since 27 December. Find out why.
- Battery cost of fast timing for a long time outside.
- What happens with no saved place, indoors with poor accuracy, and on low battery.
- How long leaving takes to be noticed. 30 seconds cannot be promised before a test.
