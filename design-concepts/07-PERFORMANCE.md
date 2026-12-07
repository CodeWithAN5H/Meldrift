# Performance considerations — Obsidian Quiet

The redesign must not measurably raise the application's cost. The PDF asks for
an application "lighter than Discord"; the M6 record already measures a light
baseline, so the redesign is held to a **budget**, not a wish.

Nothing in this document claims a measured improvement. Section 2 is the measured
baseline; section 4 is the target the redesign must meet after implementation;
section 7 is how it will be measured. Until section 7 is run on the new UI, the
redesign's performance is **unverified**.

---

## 1. Hardware and build used for the baseline

From `docs/M6_VERIFICATION.md`: Windows 11 Pro 10.0.26200, Intel i5-14400F
(10 cores / 16 threads), 16 GB RAM, RTX 3060, 1920×1080, WebView2
158.0.4370.33, production release build, one host and one viewer on loopback,
1280×720 entire-display capture, Auto preset, synthetic 440/660 Hz microphone.
CPU is app + WebView2 children as a share of 16 logical processors, sampled once
per second over a 20–30 s state; memory is working set. Frame time is the 95th
percentile of frame durations over a 60 s DevTools performance recording.
Startup is cold start to interactive, median of 10 runs. Idle is Home open for 5
minutes. These definitions apply to §2 and §4.

## 2. Measured baseline (M6)

| State | Host CPU | Host memory | Viewer CPU | Viewer memory | Video |
| --- | --- | --- | --- | --- | --- |
| Idle, signed in | **0.4%** | **439 MB** | 0.1% | 430 MB | — |
| Voice only (2 peers) | 16.7% | 505 MB | 14.8% | 493 MB | — |
| Stream host, no viewer | 30.6% | 581 MB | — | — | capture only |
| Host + spectator | 42.8% | 625 MB | 15.8% | 526 MB | 720p30, ~305 kbps/viewer |
| Voice + stream + spectator | **55.9%** | **639 MB** | **29.1%** | **534 MB** | 720p30, ~200 kbps/viewer |
| Voice + stream + control | 34.9% | 624 MB | — | — | 720p30, ~290 kbps/viewer |

Other measured facts:

- GPU engine use stayed 0.2–3.7% **system-wide** (not attributed to Meldrift).
- The encoder dominates host CPU; Chromium chose software encoding on this run
  (29 fps at 720p ≈ 1.5–2 cores).
- Voice-only CPU is higher than a raw Opus stream because the WebView2 audio
  graph (AEC, noise suppression, gain, analyser) runs; it is the real capture
  graph.
- Idle cost is low and stable: no polling, no background animation.

**The worst case has ~44% CPU headroom and 639 MB before the redesign.** The
interface must fit inside that without changing the media path.

## 3. Where the redesign spends it

The design's choices have deliberate costs and deliberate *non*-costs:

| Design decision | Cost | Why it is acceptable |
| --- | --- | --- |
| Bundled WOFF2 fonts (Manrope + Plex Mono) | ~80–150 KB on disk, one parse on start; no network request | Prevents a font fetch on launch and on every settings screen shift |
| No `backdrop-filter` anywhere | saves a per-frame GPU + readback on the voice dock, remote bar and video overlays | The host is often encoding while these surfaces are visible |
| No glow, no coloured shadows, no pulsing loops | saves continuous repaints while idle | Idle is 0.4%; a decorative pulse could double it |
| Animate colour/opacity only | compositor-only changes, no layout | No reflow inside a chat list while messages arrive |
| At most 3 continuous animations (spinner, typing dots, level meter) | only while visible; level meter only while transmitting | Otherwise nothing repaints in the background |
| Shadows only on floating surfaces (dock, float, modal) | a handful of static layers | Rows and cards use hairlines, not blur |
| Virtualised lists > 200 rows | bounded DOM | A server with thousands of messages never mounts thousands of nodes |
| Sidebar resize via width state | one reflow on drag, throttled to animation frames | Not a per-pixel React render |
| Stream stats 1 Hz (mono) | 1 re-render/s, only while streaming | Not a 60 Hz timer |
| Skeleton pulse (1.2s) | only while loading, ≤ 6 rows | Stops when content arrives |

## 4. Budgets the implementation must meet

These are limits for the redesign **after** implementation, on the §1 hardware,
compared with §2. They are not results.

| Metric | Baseline | Budget | Why this number |
| --- | --- | --- | --- |
| Idle CPU (signed in, Home open) | 0.4% | **≤ 0.6%** | Idle is the signature of a light app; +50% is already generous |
| Idle memory | 439 MB | **≤ 470 MB** | One renderer tree change, no duplicate model |
| Voice-only CPU added | 16.7% | **≤ 17.7%** | The UI overlay is on screen while in voice but does not animate constantly |
| Host streaming CPU added | 42.8% | **≤ 44.3%** | The stage, stats and viewer list add renders, not encode work |
| Worst case (voice + stream + spectator) | 55.9% | **≤ 58.4%** | ~2.5 points; above that, the UI is costing encode headroom |
| Viewer CPU (voice + stream) | 29.1% | **≤ 31%** | Decode plus a stats re-render at 1 Hz |
| Memory in a streaming session | 639 MB | **≤ 679 MB total (+40 MB)** | The larger UI tree; the stage is the same `<video>` |
| Camera-in-voice | not measured | evaluate with a physical camera before setting a budget | M7 is implemented but camera performance is not in the M6 baseline; do not infer it from voice-only numbers |
| Frame time at rest | not measured | **≤ 2 ms** | A static UI should be essentially free |
| Frame time with stage + chat | not measured | **≤ 4 ms** | Leaves ~29 fps encode unaffected |
| Startup to interactive | not measured for the redesign | **≤ the current release's startup, +150 ms max** | Fonts load locally; no new blocking work |
| Animation smoothness | 60 Hz display | **no dropped frames in rail/panel transitions** | Transitions are 140–220ms colour/opacity |
| Long tasks during navigation | none observed | **no task > 50 ms** | Screens virtualise and preload fixtures/state |

If a budget is exceeded, the design must be simplified (fewer visible cards, less
stats cadence, smaller tree), not the media path.

## 5. Startup

Startup order matters more than size:

1. Native window and title bar paint first (no white flash; the background is
   `--bg-app` before any React mount).
2. Shell (title bar, rail, sidebar skeleton, voice dock if resuming) mounts with
   fixed heights so nothing shifts.
3. Restore local state from SQLite; do not block the paint on a network call.
4. Fonts are local; they load while the skeleton is visible. The greeting may
   reflow once (documented in `06-FEASIBILITY.md` §4).
5. Screens mount lazily per destination; the Home screen does not mount the
   settings tree, and the stage component is not loaded until a stream exists.

Rules:

- No new network request on startup (no fonts CDN, no analytics, no icon fetch).
- No spinner that replaces the whole shell; skeletons keep the layout.
- No blocking font `@import`; the local WOFF2 files are `preload`ed and
  `font-display: swap`.
- No CSS-in-JS runtime added; plain CSS and tokens keep the initial style parse
  small.

## 6. Background cost

- No timers run while idle; presence uses server events, not polling.
- Stream stats update at 1 Hz only while a stream is live and only from the
  existing WebRTC stats.
- The voice level meter runs only while the microphone is open and only
  re-renders the meter element.
- Notifications use events; no interval to check for them.
- No animation when the window is hidden or minimised: the app pauses raf-based
  meters and the seed animation, and resumes on visibility.
- The browser's own scrollbars and the app's scroll regions do not animate.

## 7. How this will be verified (not yet run)

After implementation, in a release build on the §1 hardware:

1. Measure idle (Home open, 5 minutes) CPU/memory and compare with §2.
2. Measure voice-only (2 peers), host streaming, host + spectator, and voice +
   stream + spectator exactly as M6 did, same capture/duration/preset.
3. Record frame time with the stage live using Developer Tools performance
   recording over 60 s, and report the 95th percentile.
4. Measure startup to interactive (cold start, 10 runs) and compare with the
   current release.
5. Check long tasks during rail/panel navigation, settings, search and palette.
6. Check GPU engine counters system-wide during the same states, noting that they
   are not attributed to Meldrift alone.
7. Record results in a new verification record (`docs/M7_VERIFICATION.md` or the
   design package) with the same classification (Verified / not verified /
   known limitation). Do not claim a number before it is measured.

A useful extra check: run the redesigned UI with the stream **not** live and
confirm idle stays at the idle budget, because a decorative rewrite that animates
the workspace would show up there first.

## 8. Honest statement

The design is built to be *cheap*: no blur, no glow, no layout animation, no
network on start, virtualised lists, local fonts and three short animations. That
makes a performance regression unlikely but does not prove one is absent.
**Measured: the baseline above. Unmeasured: the redesign's own cost.** The budget
and verification plan exist so the claim can be tested, not assumed.
