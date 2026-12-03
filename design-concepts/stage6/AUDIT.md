# Correction-pass audit — evidence against the real project

This file records what was actually checked, how, and the result. It supports the
corrections in `01`–`09`. Nothing here is inferred from the design docs.

## 1. Method

- Git baseline captured before edits: `stage6/GIT-BASELINE.md`.
- Tokens: read `src/design/tokens.css`, `base.css`; counted `var(--x)` references
  and token definitions across `src/**/*.{css,tsx,ts}`; found hardcoded purple
  values with ripgrep.
- Fonts: `git ls-files | grep -Ei '\.(woff2?|ttf|otf)$'`; directory listing of
  `src/design/`.
- Streaming cap: read `shared/protocol.ts` constants and `server/src/app.ts`
  `maxStreamViewers`.
- Lock: searched `src-tauri/src` for Windows session/lock events; read the focus
  watchdog in `control.rs` (lines 95–174, 690–770).
- Groups / search / transfers / tabs / PiP: ripgrep over `src`, `server/src`,
  `shared`.
- Contrast: WCAG 2.1 relative-luminance and contrast-ratio computation in Python
  over the proposed token pairs (not estimated by eye).
- Font licences: Google Fonts/Manrope OFL text and the IBM Plex `LICENSE.txt`.
- Prototype: headless Chrome, DOM dump on all new routes for errors, then captures
  and visual review of the remaining screens and 1280 variants.

## 2. Token audit

**Definitions vs references:** 80 tokens defined in `src/design/tokens.css`,
70 distinct tokens referenced via `var()` in `src`. Four duration tokens are
defined twice (a base value plus a reduced-motion override).

**Defined but never referenced** (14, after de-duplicating the media-query
overrides): `--accent-deep`, `--accent-wash-strong`, `--bg-void`,
`--ease-in-out`, `--r-xs`, `--s-1`, `--s-6`, `--s-7`, `--s-8`, `--s-9`, `--s-10`,
`--shadow-raised`, `--surface-sunken`, `--z-overlay`.

**Referenced with no `:root` definition** (8): `--av-bg`, `--av-size`, `--btn-h`,
`--fill`, `--level`, `--swatch`, `--tile-a`, `--warn`. These are **component-local
custom properties** set inline or in a component rule (e.g. `style="--av-size:…"` in
`src/components/ui.tsx`, `--btn-h` in `primitives.css`, `--tile-a` in
`games.css`/`home.css`), not missing design tokens. They stay component-local.

**Reference counts that decide renames:**

| Token | References | Decision |
| --- | --- | --- |
| `--accent` | 9 | Keep name, change value |
| `--accent-bright` | 28 | Keep name, change value |
| `--accent-deep` | 0 | Keep (unused but public); value changes |
| `--accent-wash` | 4 | Keep name |
| `--accent-wash-strong` | 0 | Keep; value changes |
| `--accent-glow` | 3 (`App.css:106`, `primitives.css:46`, `voice.css:232`) | Rename to `--focus-halo` and update those 3 call sites |
| `--line-accent` | 7 | Keep name; value changes (no `--accent-line` duplicate) |
| `--surface-panel-2` | 1 (`room.css:86`) | Keep |
| `--surface-raised-hover` | 3 | Keep |
| `--text-on-accent` | 1 | Keep |
| `--rail-w`, `--context-w`, `--titlebar-h`, `--dock-h` | 1, 1, 2, 2 | Keep names; values change |
| `--sidebar-w` | 3 | Keep |
| `--gutter` | 3 | Keep |
| spacing `--s-1…--s-10` | 5,2,5,4,2,0,0,0,0,0 | Keep all; unused ones stay (public scale) |
| radius `--r-xs…--r-3xl`, `--r-pill` | 0,18,11,22,10,8,3,34 | Keep all |
| shadows `--shadow-panel/raised/dock/pop` | 3,0,1,5 | Keep all |
| type `--fs-*`, `--font-*` | 45… | Keep all |

**Design-document token names that do not exist in production:** `--radius-*`,
`--space-*`, `--accent-line`, `--status-*`, `--surface-card`, `--surface-float`,
`--line-hairline`, `--text-disabled`, `--focus-halo`. Production keeps its
existing names; aliases are added at `:root` in M1 so component CSS needs no
mass rename:

| Design name | Production name / alias |
| --- | --- |
| `--radius-xs/sm/md/lg/xl/2xl` | `--r-xs/sm/md/lg/xl/2xl` |
| `--space-1…16` | `--s-1…--s-10` where they exist; `--space-*` added only for gaps with no step |
| `--accent-line` | `--line-accent` |
| `--status-online/warning/danger` | `--green` / `--amber` / `--red` |
| `--status-*-wash` | `--green-wash` / `--amber-wash` / `--red-wash` |
| `--surface-card` | `--surface-panel-2` |
| `--surface-float` | new alias to `--shadow-pop` surface use (float on `--surface-panel`) |
| `--line-hairline` | new, default `#14171c` |
| `--text-disabled` | new, `#5b636b` |
| `--focus-halo` | renamed from `--accent-glow` |

**Hardcoded purple values:** 56 occurrences in 16 files, all must move to tokens
in M1. Counts:

| File | Occurrences |
| --- | --- |
| `src/app/App.css` | 9 |
| `src/design/base.css` | 1 (`::selection`) |
| `src/design/primitives.css` | 1 |
| `src/design/tokens.css` | 7 (the token definitions) |
| `src/features/chat/chat.css` | 2 |
| `src/features/friends/friends.css` | 3 |
| `src/features/home/home.css` | 3 |
| `src/features/modals/modals.css` | 2 |
| `src/features/onboarding/onboarding.css` | 2 |
| `src/features/palette/palette.css` | 2 |
| `src/features/room/room.css` | 5 |
| `src/features/rooms/rooms.css` | 2 |
| `src/features/settings/settings.css` | 4 |
| `src/features/sidebar/sidebar.css` | 7 |
| `src/features/voice/voice.css` | 3 |
| `src/icons/MeldriftMark.tsx` | 2 (`#8b5cf6`, `#6d28d9` stops) |

Hardcoded purple appears as `#8b5cf6`, `#a78bfa`, `#6d28d9` and
`rgba(139, 92, 246, α)` with α ∈ {0.02, 0.06, 0.08, 0.10, 0.12, 0.14, 0.16, 0.18,
0.19, 0.22, 0.24, 0.25, 0.26, 0.28, 0.30, 0.35, 0.40, 0.50, 0.55, 0.60}. None of
them may remain after the redesign; each maps to the new accent or focus halo.

## 3. Contrast (computed, WCAG 2.1)

Worst-case surfaces, not only `--bg-app`:

| Pair | Ratio | Verdict |
| --- | --- | --- |
| primary on app / panel / raised-2 | 17.36 / 16.92 / 14.45 | AAA |
| secondary on app / panel / raised-2 | 7.62 / 7.42 / 6.34 | AAA |
| tertiary on app / panel | 5.13 / 5.00 | AA |
| **tertiary on raised-2** | **4.27** | **Fails AA normal text** → use secondary on raised rows, or tertiary only ≥18.66px bold / ≥24px |
| disabled on app / raised-2 | 3.23 / **2.69** | Not for essential text; below 3:1 only on raised rows |
| accent on app / raised-2 | 7.83 / 6.52 | AA |
| accent-deep on app / raised-2 | 4.93 / **4.10** | AA only on ground; not on raised rows |
| online / warning / danger on raised-2 | 6.35 / 6.34 / 5.82 | AA |
| on-accent on accent / bright / deep | 7.65 / 9.95 / 4.81 | AA (deep only for ≥4.5 UI text) |
| on-light on tooltip `#e8eaed` | 16.34 | AAA |
| focus ring `accent-bright` vs app / raised-2 | 10.18 / 8.47 | ≥3:1 non-text |
| focus ring `accent` | 7.83 / 6.52 | ≥3:1 |
| **`--line-accent` hairline** | **1.79 / 1.49** | **Not a non-text indicator**; never the only focus/selection signal |

Existing production tokens (for context): primary 16.99, secondary 7.21,
**tertiary 3.56 on panel (fails AA)**, accent 4.70 on app, accent-bright 7.31;
the 5.5% white hairline composites to ~1.1 contrast (decorative only).

## 4. Fonts

- **No font binaries exist**: none tracked in Git and none under `src/design/`.
  The prototype still loads Google Fonts via `@import` in `mockups/app.html`.
  Therefore the docs' claim that fonts are already bundled is corrected to
  "required, not yet present"; bundling is M1 work.
- **Manrope**: SIL Open Font License 1.1, "Copyright 2018 The Manrope Project
  Authors (github.com/googlefonts/manrope)". Variable font; OFL.txt must ship with
  every copy (stand-alone text file, readable header or machine-readable metadata).
- **IBM Plex Mono**: SIL Open Font License 1.1, "Copyright © 2017 IBM Corp. with
  Reserved Font Name 'Plex'". Static 400/500; OFL.txt must ship; a modified font
  may not use the reserved name "Plex".
- The OFL allows bundling in an application; the font may not be sold by itself,
  and derivatives must stay under OFL. No attribution is required in the UI, but the
  licence text and copyright notice must accompany the font files.
- Offline packaging: local WOFF2 files with `@font-face` and `font-display: swap`,
  preloaded, no `fonts.googleapis.com` request; test by blocking network and
  reloading. Budget ≤150 KB.

## 5. Code facts behind cross-document corrections

- **Streaming cap:** `ROOM_MAX_MEMBERS = 3`; `STREAM_MAX_VIEWERS =
  ROOM_MAX_MEMBERS - 1 = 2`; server `maxStreamViewers = min(2, members - 1)` and
  viewers are counted separately from the host. So **two viewers, host not
  counted**, even when a room is configured larger (up to 32). `README.md`
  (two viewers) is right; `docs/STATUS.md` ("four viewers", lines 71/560/638) and
  `docs/STREAMING.md` (lines 149/199/260) are stale.
- **Windows lock:** no session/lock notification is registered anywhere in
  `src-tauri` (the only "lock" matches are `Mutex`). The focus watchdog checks
  the foreground window every 120 ms; a lock screen takes focus away, so injection
  pauses and held input is released, but **the grant is not revoked and nothing
  handles the lock event**. The PDF rule "locking Windows revokes remote control"
  is **not implemented**. Voice, streaming and capture behaviour on lock is
  **unverified**; no code observes lock/suspend.
- **Groups:** no group entity, membership, invite or table. The only "groups" are
  day grouping in `ChatThread.tsx`, palette command groups, and the server status
  line "Groups: up to n people" (meaning rooms).
- **File transfers:** no transfer or attachment-file code exists (`grep` for
  transfer/attachment found only profile and file-name formatting). The transfer
  design is proposed, not backed by an implementation.
- **Search:** no message/person/room search and no FTS table; only the command
  palette exists. Persistent search would need a schema migration.
- **Window tabs / PiP:** absent from the code.

## 6. Prototype verification levels

- Routes rendering without console errors: all 13 new routes (checked by DOM dump;
  zero `CONSOLE` errors after the `members` DOM-global fix).
- Captured at both sizes: 26 PNGs.
- Visually inspected: Rooms, Overview, Remote, Search, Groups, Text, Camera,
  Palette, Create, Leave, Add friend, Block, Pop-out (downscaled) at 1920; Rooms,
  Groups, Overview, Remote, Text, Camera, Search, Palette at 1280.
- Interactively tested: hash navigation, rail/tiles, palette and settings keys,
  Escape, toggles, chips, radios, simulated toast actions.
- **Not inspected:** 1280 Create/Leave/Add friend/Block dialogs and 1280 pop-out
  (its capture exceeds the image-read limit).
- **Not production-verified:** every screen. The prototype is static fixtures with
  simulated media and simulated actions; a static representation is not functional
  verification.
