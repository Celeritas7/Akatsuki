# Akatsuki Location (Android)

Records the phone's position in the background and sends it to the existing `akatsuki-ping` function. It keeps a log of why any gap happened.

- [Install guide](docs/INSTALL.md)
- [Comparison with OwnTracks](docs/compare.sql) (read only)

## How it is built

| Part | File |
|---|---|
| Which timing applies now | `core/Timing.kt` |
| Moving, still, saved places | `core/Movement.kt` |
| Queue rules: order, retry, one day, 401 | `core/Queue.kt` |
| Reasons for gaps, alert limits | `core/Gaps.kt` |
| The list of your day on the first tab | `core/Today.kt` |
| Fixes, planning, sending | `Engine.kt`, `Finder.kt`, `Http.kt` |
| Service, alarm, watchdog, restart | `LocationService.kt`, `Control.kt` |

The order of the timings, strongest first: nights switched off, low battery, out, moving, commute times, night, still.

**Out** means away from every saved place. The app then checks every minute, also while you stand in a shop. After an hour at one spot it slows down until you move on. Without a saved place there is no "out".

Three things can show that you left a saved place: the motion sensor, the loss of its Wi-Fi, and the next planned check.

The app uses no libraries. It asks Android's own location system for positions. On most phones, Google's location service is part of that system. The font is Outfit, as in the hub (licence: `app/src/main/assets`).

## Tests

- `./gradlew testDebugUnitTest` checks the rules and the on-phone storage.
- The same command draws the real screens with made-up data into `app/build/screens`.
- `test/emulator.py` runs the whole app on an Android 16 emulator against a fake server: offline, 401, location off, Doze, kill, update, restart. GitHub Actions runs it on every pull request that changes this folder.
- Neither shows that a real OnePlus keeps the app alive for days.
