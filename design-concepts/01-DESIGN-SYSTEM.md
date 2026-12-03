# Meldrift design system — Obsidian Quiet

Version 1.0 · Built from the approved Concept A screens in `stage4/` and
`stage5/`. This is the specification; it has not been applied to `src/` yet.

Every value below is final. Components (`02-COMPONENTS.md`) must reference these
tokens and must not introduce new colours, sizes, radii or timings.

---

## 1. Principles

1. **Near-black, not black.** The ground is `#050506`–`#0a0b0d`; panels sit one
   step above it. Contrast comes from hairlines and ink, not from glow.
2. **Hairlines instead of heavy chrome.** Surfaces are separated by 1px borders
   at 5–10% white. Shadows are almost invisible and only lift floating layers.
3. **One accent, used sparingly.** A muted ice-blue marks selection, focus,
   links and active controls. Green, amber and red are reserved for status.
4. **Density by intention.** Lists are compact (42–48px rows) while page margins
   stay generous; a screen never mixes both rhythms.
5. **Motion explains, never decorates.** 110–220ms colour and opacity changes;
   no parallax, bounce, pulsing borders or glow loops.
6. **Content over effect.** Placeholder imagery is used only where real media
   will live (video tiles, camera preview, stream preview).

---

## 2. Colour tokens

All values are sRGB hex. Token names are stable; they map onto the names already
used in `src/design/tokens.css` so the migration is a value change plus a few
new additions (§2.9).

### 2.1 Ground and surfaces

| Token | Hex | Use |
| --- | --- | --- |
| `--bg-void` | `#050506` | Window backdrop behind everything, splash, letterboxing |
| `--bg-app` | `#0a0b0d` | Workspace ground, page background |
| `--surface-card` | `#0c0e11` | Cards, list containers, panels that need separation from the ground |
| `--surface-panel` | `#0d0f12` | Rail, context panel, members panel, title strip |
| `--surface-sunken` | `#08090b` | Wells behind lists, scroll areas, inset media |
| `--surface-raised` | `#13161a` | Hovered rows, pressed controls, chips at rest |
| `--surface-raised-hover` | `#181c22` | Hover on an already-raised surface |
| `--surface-raised-2` | `#1b2026` | Active/pressed controls, selected chips, server tiles |
| `--surface-input` | `#0b0d10` | Text fields, selects, search fields |
| `--surface-scrim` | `rgba(4,5,6,0.72)` | Modal and dialog scrim |
| `--surface-float` | `#0e1013` | Popovers, menus, tooltips, floating bars |
| `--surface-float-strong` | `rgba(8,9,11,0.94)` | Floating bars over video (dock, remote bar) |

### 2.2 Text

| Token | Hex | Use | Contrast on `--bg-app` |
| --- | --- | --- | --- |
| `--text-primary` | `#eef1f3` | Names, headings, primary values | 17.36:1 |
| `--text-secondary` | `#9aa2aa` | Body, message text, row metadata | 7.62:1 |
| `--text-tertiary` | `#7b838c` | Labels, timestamps, section headers | 5.13:1 (not on raised rows, 4.27) |
| `--text-disabled` | `#5b636b` | Disabled labels only (never essential information) | 3.23:1 on app, 2.69:1 on raised rows |
| `--text-on-accent` | `#061013` | Text on an accent-filled control | 7.65:1 |
| `--text-on-light` | `#0a0b0d` | Text on the inverted tooltip surface (`#e8eaed`) | 16.34:1 |

`--text-disabled` is below AA for body text on purpose. It is only allowed for
labels of controls that are already visibly disabled through opacity and a
`not-allowed` cursor; the state is never communicated by colour alone.

The ratios above are against `--bg-app`; panel and raised-row values are in §2.7.
Tertiary drops to 4.27:1 on raised rows, so raised rows use secondary text.

### 2.3 Accent

| Token | Hex | Use |
| --- | --- | --- |
| `--accent` | `#84a9b8` | Focus rings, active icons, links, selected values |
| `--accent-bright` | `#9dc0cd` | Hovered links and focus ring highlight |
| `--accent-deep` | `#5d8595` | Pressed accent, accent text on light areas |
| `--accent-wash` | `rgba(132,169,184,0.12)` | Accent-filled chips, selected rows, send button |
| `--accent-wash-strong` | `rgba(132,169,184,0.20)` | Hover on accent-filled controls |
| `--line-accent` | `#2a3f4a` | Accent hairline, focus border, selected inset bar (design alias `--accent-line`) |
| `--focus-halo` | `rgba(132,169,184,0.18)` | 2px focus ring halo only. Renamed from `--accent-glow`; three call sites change (`App.css:106`, `primitives.css:46`, `voice.css:232`) |

The accent is never used for large fills or full backgrounds. It is a marker,
not a theme colour.

### 2.4 Status

| Token | Hex | Wash | Use |
| --- | --- | --- | --- |
| `--status-online` | `#6fae90` | `rgba(111,174,144,0.13)` | Presence: online, voice connected, stream healthy |
| `--status-idle` | `#cf9470` | `rgba(207,148,112,0.13)` | Presence: idle, away, reconnecting |
| `--status-dnd` | `#c98a84` | `rgba(201,138,132,0.14)` | Presence: do not disturb, muted, failed, destructive |
| `--status-offline` | `#7b838c` | — | Presence: offline, not in voice, ended |
| `--status-live` | `#cf9470` | `rgba(207,148,112,0.12)` | LIVE badge, streaming indicator |
| `--status-success` | `#6fae90` | `rgba(111,174,144,0.13)` | Success toast, saved, sent |
| `--status-warning` | `#cf9470` | `rgba(207,148,112,0.14)` | Warning toast, reconnecting, waiting for approval |
| `--status-danger` | `#c98a84` | `rgba(201,138,132,0.14)` | Error toast, destructive actions, declined, revoked |

Status colours always ship with an icon or a text label. Presence dots are
paired with text in lists and with a title in compact spots; colour alone never
carries meaning.

### 2.5 Lines

| Token | Hex | Use |
| --- | --- | --- |
| `--line-hairline` | `#14171c` | Row separators inside a card |
| `--line` | `#1a1e24` | Card and panel borders, control outlines at rest |
| `--line-strong` | `#232830` | Hover on outlined controls, dividers that must read |
| `--line-accent` | `#2a3f4a` | Focus, selected, active channel inset bar |

Hairlines are 1px, always. A 2px line exists only as the accent inset bar of a
selected navigation row.

### 2.6 Overlays and alpha

| Token | Value | Use |
| --- | --- | --- |
| `--scrim` | `rgba(4,5,6,0.72)` | Behind modals and dialogs |
| `--overlay-bar` | `rgba(8,9,11,0.94)` | Voice dock over video, remote-control bar |
| `--overlay-chip` | `rgba(7,9,11,0.88)` | LIVE badge, stats cards over video |
| `--scrim-video-soft` | `rgba(0,0,0,0.35)` | Caption scrim at the bottom of a video tile |

Blur is not used. Floating surfaces over video use alpha only; `backdrop-filter`
is forbidden because it costs GPU time while encoding.

### 2.7 Contrast results

Computed on 2026-12-03 with WCAG 2.1 relative luminance for the actual token
pairs (not estimated). Columns are the three surfaces a control can sit on; the
worst case is `--surface-raised-2 #1b2026`.

| Pair | App `#0a0b0d` / panel `#0d0f12` / raised-2 `#1b2026` | Requirement |
| --- | --- | --- |
| Primary text | 17.36 / 16.92 / 14.45 | AAA |
| Secondary text | 7.62 / 7.42 / 6.34 | AAA |
| Tertiary text | 5.13 / 5.00 / 4.27 | AA on app/panel; **not AA on raised rows** |
| Disabled text | 3.23 / 3.15 / 2.69 | Non-essential labels only |
| Accent text | 7.83 / 7.63 / 6.52 | AA |
| Accent-deep text | 4.93 / 4.80 / 4.10 | AA on the ground only |
| Online / warning / danger text | 7.63 / 7.42 / 5.82 | AA |
| `--text-on-accent` on accent / bright / deep | 7.65 / 9.95 / 4.81 | AA |
| Tooltip ink `#0a0b0d` on `#e8eaed` | 16.34 | AAA |
| Focus ring `--accent-bright` vs app / raised-2 | 10.18 / 8.47 | ≥3:1 non-text |
| `--line-accent` hairline vs app / raised-2 | 1.79 / 1.49 | **Not a state indicator** |

Rules:

- Tertiary text is used only on the app ground, cards and panels. On raised rows
  (hovered rows, selected chips, server tiles) it is replaced by secondary text
  (`#9aa2aa`, 6.34:1).
- Disabled text (2.69:1 on raised rows) never carries essential information and
  is never the only disabled signal: opacity and a `not-allowed` cursor are always
  present too.
- The focus ring is `--accent-bright` at 2px: 10.18:1 against the ground and
  8.47:1 against raised rows. `--line-accent` alone is never the focus or
  selection signal (1.79:1 is below the 3:1 non-text minimum).
- Hairlines are decorative separators. Selected, focused and disabled states
  always change background or text colour, or add the ring, in addition to any
  border change.

### 2.8 Icons

Icons use the current ink of the row (`--text-secondary` at rest, `--text-primary`
for the selected row, `--accent` for active controls). Status icons use their
status colour. The brand mark uses `--text-secondary` with an accent inner shape;
it is a placeholder and is replaced without altering layout (see §4.6).

### 2.9 Migration from the current production token set

Audited 2026-12-03 against `src/`; evidence in `stage6/AUDIT.md` §2. The current
set defines 80 tokens and 70 are referenced via `var()`. The migration changes
**values and keeps names**, so the 70 call sites do not move.

Rules:

1. No token is removed while it is referenced. The 14 defined but unreferenced
   tokens stay on the public surface and only take new values.
2. Hardcoded purple — 56 occurrences in 16 files, listed in `AUDIT.md` §2 — is
   replaced with tokens in M1. No literal `#8b5cf6`, `#a78bfa`, `#6d28d9` or
   `rgba(139,92,246,α)` may remain.
3. Component-local properties (`--av-size`, `--av-bg`, `--fill`, `--btn-h`,
   `--tile-a`, `--warn`, `--swatch`, `--level`) are not design tokens and are
   untouched.
4. Design-document names are aliases at `:root`; production keeps its names, so
   component CSS needs no mass rewrite (alias table below).

| Current token | Current value | New token | New value |
| --- | --- | --- | --- |
| `--bg-void` | `#07060b` | `--bg-void` | `#050506` |
| `--bg-app` | `#0a0810` | `--bg-app` | `#0a0b0d` |
| `--surface-panel` | `#100e18` | `--surface-panel` | `#0d0f12` |
| `--surface-panel-2` | `#0d0b14` | `--surface-panel-2` | `#0c0e11` (design alias `--surface-card`) |
| `--surface-raised` | `#16131f` | `--surface-raised` | `#13161a` |
| `--surface-raised-hover` | `#1c1828` | `--surface-raised-hover` | `#181c22` |
| `--surface-sunken` | `#0b0911` | `--surface-sunken` | `#08090b` |
| `--surface-input` | `#14111d` | `--surface-input` | `#0b0d10` |
| `--line` | `rgba(255,255,255,0.055)` | `--line` | `#1a1e24` |
| `--line-strong` | `rgba(255,255,255,0.10)` | `--line-strong` | `#232830` |
| `--line-accent` | `rgba(139,92,246,0.40)` | `--line-accent` | `#2a3f4a` (design alias `--accent-line`) |
| `--text-primary` | `#f3f0fa` | `--text-primary` | `#eef1f3` |
| `--text-secondary` | `#a29bb8` | `--text-secondary` | `#9aa2aa` |
| `--text-tertiary` | `#6e677f` | `--text-tertiary` | `#7b838c` |
| `--text-on-accent` | `#ffffff` | `--text-on-accent` | `#061013` |
| `--accent` | `#8b5cf6` | `--accent` | `#84a9b8` |
| `--accent-bright` | `#a78bfa` | `--accent-bright` | `#9dc0cd` |
| `--accent-deep` | `#6d28d9` | `--accent-deep` | `#5d8595` |
| `--accent-wash` | `rgba(139,92,246,0.12)` | `--accent-wash` | `rgba(132,169,184,0.12)` |
| `--accent-wash-strong` | `rgba(139,92,246,0.20)` | `--accent-wash-strong` | `rgba(132,169,184,0.20)` |
| `--accent-glow` | `rgba(139,92,246,0.35)` | `--focus-halo` | `rgba(132,169,184,0.18)` (rename, 3 call sites) |
| *(none)* | — | `--line-hairline` | `#14171c` |
| *(none)* | — | `--surface-float` | `#0e1013` |
| *(none)* | — | `--text-disabled` | `#5b636b` |
| `--green` | `#3ddc97` | `--green` | `#6fae90` (design alias `--status-online`) |
| `--green-wash` | `rgba(61,220,151,0.13)` | `--green-wash` | `rgba(111,174,144,0.13)` (alias `--status-online-wash`) |
| `--red` | `#f2555f` | `--red` | `#c98a84` (alias `--status-danger`) |
| `--red-wash` | `rgba(242,85,95,0.14)` | `--red-wash` | `rgba(201,138,132,0.14)` (alias `--status-danger-wash`) |
| `--amber` | `#f5b24b` | `--amber` | `#cf9470` (alias `--status-warning`) |
| `--amber-wash` | `rgba(245,178,75,0.14)` | `--amber-wash` | `rgba(207,148,112,0.14)` (alias `--status-warning-wash`) |

Layout metrics also change (rail 132 → 64, sidebar 304 → 232, context 276 → 232,
title bar 68 → 40, dock 64 → 46). The complete map is in §4.

Design-name aliases (added at `:root` in M1; production names stay):

| Design name | Production name |
| --- | --- |
| `--radius-xs…--radius-2xl` | `--r-xs…--r-2xl` |
| `--space-1…--space-16` | `--s-1…--s-10` where they exist; `--space-*` added only for gaps with no step |
| `--accent-line` | `--line-accent` |
| `--surface-card` | `--surface-panel-2` |
| `--status-online` / `--status-*-wash` | `--green` / `--green-wash` |
| `--status-warning` / `--status-*-wash` | `--amber` / `--amber-wash` |
| `--status-danger` / `--status-*-wash` | `--red` / `--red-wash` |

New tokens added in M1 (none conflicts with an existing reference):
`--line-hairline` `#14171c`, `--surface-float` `#0e1013`, `--text-disabled`
`#5b636b`, `--focus-halo`, plus the aliases above.

---

## 3. Typography

### 3.1 Families

| Token | Value |
| --- | --- |
| `--font-ui` | `"Manrope", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif` |
| `--font-display` | `"Manrope", "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif` |
| `--font-mono` | `"IBM Plex Mono", "Cascadia Mono", Consolas, ui-monospace, monospace` |

**Status: not yet bundled — verified 2026-12-03.** No WOFF2, OTF or TTF file is
tracked in Git or present under `src/design/`; the prototype still loads Google
Fonts via `@import` in `mockups/app.html`. Production **must** bundle the files in
M1 because Meldrift is offline-first and must start without a network request.
Required: one Manrope variable WOFF2 (Latin subset), IBM Plex Mono 400 and 500
WOFF2, their `OFL.txt` notices, local `@font-face` with `font-display: swap` and
preload; total ≤ 150 KB.

Licences (verified): **Manrope** — SIL Open Font License 1.1, "Copyright 2018 The
Manrope Project Authors (github.com/googlefonts/manrope)". **IBM Plex Mono** — SIL
Open Font License 1.1, "Copyright © 2017 IBM Corp. with Reserved Font Name
'Plex'"; a modified font may not use the reserved name. The OFL requires each
copy to include the copyright notice and licence text and forbids selling the
fonts on their own. `Segoe UI Variable` is the fallback on Windows 11 and
`Segoe UI` on Windows 10.

### 3.2 Scale

| Name | Token | Size / line height | Weight | Tracking | Case | Use |
| --- | --- | --- | --- | --- | --- | --- |
| Display | `--type-display` | 30 / 32 (1280), 38 / 41 (1920) | 600 | −0.028em | Sentence | Home greeting, onboarding titles |
| Page title | `--type-title` | 17 / 22 | 650 | −0.012em | Sentence | Screen title, settings section title |
| Heading | `--type-heading` | 15 / 20 | 650 | −0.008em | Sentence | Card titles that carry content (profile name) |
| Body | `--type-body` | 13.5 / 20 | 400 | 0 | Sentence | Message body, settings descriptions |
| Chat message | `--type-chat` | 13 / 21 | 400 | 0 | Sentence | Chat and DM message text |
| Name | `--type-name` | 13 / 16 | 650 | 0.002em | Sentence | Member, friend, channel names |
| Secondary | `--type-secondary` | 12.5 / 18 | 550 | 0.004em | Sentence | Row metadata, settings values, quick actions |
| Small | `--type-small` | 11.5 / 16 | 500 | 0.004em | Sentence | Secondary metadata, chips |
| Micro | `--type-micro` | 10.5 / 14 | 600 | 0.09em | UPPERCASE | Buttons and chips that need compact labels |
| Label | `--type-label` | 10 / 14 | 600 | 0.13em | UPPERCASE | Section labels, metadata headers |
| Micro-mono | `--type-mono-micro` | 9 / 13 | 500 | 0.08em | UPPERCASE | Timestamps, counts, stats keys |
| Mono | `--type-mono` | 11 / 16 | 500 | 0.02em | As written | Ids, invite codes, latency, bitrate |

### 3.3 Weights

| Token | Value | Use |
| --- | --- | --- |
| `--weight-regular` | 400 | Body and chat text |
| `--weight-medium` | 550 | Secondary values, small labels |
| `--weight-semibold` | 600 | Labels, micro buttons, display |
| `--weight-bold` | 650 | Titles, names |
| `--weight-heavy` | 700 | Only the concept display heading in marketing surfaces |

Never fake a weight with text-shadow or synthetic bold. The variable font covers
400–800.

### 3.4 Rules

1. Metadata is uppercase, tracked `0.09–0.13em`, and never longer than ~30
   characters at the label size. Long text is sentence case, never uppercase.
2. Only one display size exists per screen. The greeting may use it; a card title
   may not.
3. Timestamps, counts, invite codes, latency and bitrate use the mono family.
   Names, messages and descriptions never do.
4. Line height for chat is 1.6 so consecutive lines stay readable at 13px.
5. Text truncates with an ellipsis; it never wraps in a list row or a button.
   Truncation is always paired with a title/tooltip for the full value.
6. Numerals are proportional except in mono contexts, where they are tabular by
   virtue of the mono font.

---

## 4. Dimensions

### 4.1 Spacing scale

An intentional **2/4 px scale** (2, 4, 6, 8, then 4 px steps and 8 px steps at
the large end), named `--space-*` as design aliases for production `--s-*`:

| Token | Value | Typical use |
| --- | --- | --- |
| `--space-1` | 2px | Dot offsets, micro gaps |
| `--space-2` | 4px | Icon-to-label gap in compact rows |
| `--space-3` | 6px | Chip padding, tight groups |
| `--space-4` | 8px | Row internal padding, icon buttons |
| `--space-5` | 10px | Control padding, list insets |
| `--space-6` | 12px | Card padding (compact), grid gap at 1280 |
| `--space-7` | 14px | Card padding, section gaps |
| `--space-8` | 16px | Row padding, card head padding |
| `--space-9` | 20px | Card padding (1920), grid gap (1920) |
| `--space-10` | 24px | Page gutters, message padding |
| `--space-11` | 28px | Section separation |
| `--space-12` | 32px | Page padding at 1280, empty-state padding |
| `--space-13` | 40px | Settings page padding |
| `--space-14` | 48px | Large page gutters |
| `--space-15` | 56px | Home page gutters (1920) |
| `--space-16` | 64px | Maximum page gutter |

### 4.2 Radii

| Token | Value | Use |
| --- | --- | --- |
| `--radius-xs` | 4px | Tags, keycaps, count badges |
| `--radius-sm` | 6px | Chips, small tags, hairline marks |
| `--radius-md` | 8px | Rows, icon buttons, inputs |
| `--radius-lg` | 10px | Buttons, composer, fields |
| `--radius-xl` | 12px | Cards, panels, media tiles |
| `--radius-2xl` | 14px | Hero cards, dialogs |
| `--radius-pill` | 999px | Presence dots, avatars, filter pills |

Corners are component-dependent: 12 for a card, 9–10 for a control inside it,
6–7 for a chip inside that. A card and its child never share a radius.

### 4.3 Control heights

| Token | Value | Use |
| --- | --- | --- |
| `--h-dot` | 5px | Presence dot |
| `--h-avatar-22` | 22px | Stacked voice avatars |
| `--h-avatar-28` | 28px | Conversation list avatar |
| `--h-avatar-30` | 30px | Member and row avatar |
| `--h-avatar-32` | 32px | Friend row avatar |
| `--h-avatar-36` | 36px | Chat message avatar |
| `--h-avatar-56` | 56px | Profile and voice tile avatar |
| `--h-chip` | 26px | LIVE chip, tags |
| `--h-control-sm` | 26px | Small button, compact action |
| `--h-icon-button` | 30px (1920), 28px (1280) | Icon button |
| `--h-control` | 32px | Button, field, select |
| `--h-row-compact` | 42px (1280) | List row at 1280 |
| `--h-row` | 48px (1920) | List row at 1920 |
| `--h-toggle` | 20px | Toggle (34×20) |
| `--h-btn-lg` | 42px | Primary page action |
| `--h-composer` | 42px (1280), 46px (1920) | Message composer |
| `--h-chrome` | 40px (title bar) | Window chrome |
| `--h-panel-head` | 52px (1920), 48px (1280) | Panel and screen header row |
| `--h-row-chat` | 54px (workspace header) | Channel header row |
| `--h-voice-dock` | 46px | Voice strip at the bottom of the app |

### 4.4 Widths

| Token | Value | Notes |
| --- | --- | --- |
| `--w-rail` | 64px | Icon rail (1920); 56px at 1280 |
| `--w-sidebar` | 232px | Rooms / channels / DMs (default) |
| `--w-sidebar-min` | 204px | Resizable minimum |
| `--w-sidebar-max` | 320px | Resizable maximum |
| `--w-sidebar-collapsed` | 44px | Collapsed to icons only |
| `--w-context` | 232px | Context panel (1920); 206px at 1280 |
| `--w-members` | 232px | Members panel; 206px at 1280 |
| `--w-profile` | 300px | Friend profile panel; 272px at 1280 |
| `--w-side-chat` | 340px | Voice/stream chat panel; 300px at 1280 |
| `--w-settings-nav` | 244px | Settings category rail; 214px at 1280 |
| `--w-content` | 1180px max | Home content column |
| `--w-chat-measure` | 720px max | Message text measure |
| `--w-attachment` | 400px max | Attachment card |
| `--w-composer` | 100% | Fills the main column minus page padding |

### 4.5 Icons

| Token | Size | Use |
| --- | --- | --- |
| `--icon-xs` | 12px | Chevrons, count icons, inline marks |
| `--icon-sm` | 14px | Button icons, field icons |
| `--icon-md` | 16px | Quick actions, seats in the dock at 1280 |
| `--icon-lg` | 18px | Rail icons, dock icons at 1920 |
| `--icon-xl` | 20px | Navigation glyphs, empty-state icon |
| `--icon-2xl` | 24px | Featured empty state only |

Stroke width is 1.6 at rest and 1.75 for an active rail icon. Icons are 24×24
viewBox with a 2px optical inset. Icon-only buttons always have an accessible
label.

### 4.6 Window and panel limits

| Rule | Value |
| --- | --- |
| Design primary resolution | 1920×1080 |
| Design validation resolution | 1280×720 |
| Comfortable minimum | 1024×640 (rail 56, sidebar icon strip 44, context/members closed, composer visible) |
| Window minimum (actual Tauri config) | **940×620 — kept; this is the emergency floor, not a failure** |
| Emergency floor at 940×620 | rail 56 + icon strip 44 + main 840; the 232px sidebar overlays the workspace behind a scrim when opened; context/members stay closed; 24px page gutters; 42px composer visible; a small-window notice shows from 940 to 1023 |
| Content minimum width | 764px main column (720 chat measure + 2×22 gutters); panels collapse before it is crossed |
| Sidebar resize snap | Restore to 232px on double-click |
| Sidebar resize step | 8px, clamped to 204–320px |
| Members panel | Fixed width, never resizable |
| Context panel | Fixed width, toggleable, never resizable |
| Multi-monitor | Window may span displays; the shell does not assume a single monitor size |
| Windows scaling | All tokens are CSS pixels and must render at 100/125/150/175/200% without clipping |

Brand mark sizes: 27px in the rail, 40–44px in splash/boot, 15px in the title
bar. The mark is a placeholder: the layout references a size token, so replacing
the artwork does not move anything.

---

## 5. Visual effects

### 5.1 Shadows

| Token | Value | Use |
| --- | --- | --- |
| `--shadow-card` | none | Cards use hairlines only |
| `--shadow-raised` | `0 1px 0 rgba(255,255,255,0.03) inset, 0 10px 24px -20px rgba(0,0,0,0.85)` | Hover lift on a card surface (optional, never on rows) |
| `--shadow-dock` | `0 24px 48px -24px rgba(0,0,0,0.95), 0 1px 0 rgba(255,255,255,0.05) inset` | Voice dock over video |
| `--shadow-float` | `0 28px 70px -24px rgba(0,0,0,0.92), 0 1px 0 rgba(255,255,255,0.05) inset` | Menus, popovers, tooltips, dialogs |
| `--shadow-modal` | `0 40px 90px -30px rgba(0,0,0,0.95)` | Modal sheet |

Shadows never sit on list rows, buttons, chips or text. A hovered row changes
background, not elevation. No inner glow, colored shadows or text shadows.

### 5.2 Focus

- Keyboard focus: `outline: 2px solid var(--accent-bright); outline-offset: 2px`
  (10.18:1 against the ground, 8.47:1 against raised rows) for interactive
  controls outside inputs.
- Inputs and fields: `border-color: var(--line-accent); box-shadow: 0 0 0 3px
  var(--focus-halo)`. The hairline alone is 1.79:1, so the halo carries the
  focus state.
- Focus is `:focus-visible` only. Mouse clicks never leave a ring.
- Focus order follows visual order; every focusable element has a visible
  indicator. Focusable custom rows are buttons in the DOM (never clickable divs).
- When a dialog opens, focus moves to its first sensible control; `Esc` closes
  it and focus returns to the trigger.
- A focused hidden-by-scroll item scrolls into view; focus is never trapped
  behind a collapsed panel.

### 5.3 Hover, pressed, selected, disabled

| State | Treatment | Motion |
| --- | --- | --- |
| Hover (row) | `background: var(--surface-raised)` | 140ms ease |
| Hover (outlined control) | `background: var(--surface-raised); border-color: var(--line-strong); color: var(--text-primary)` | 140ms ease |
| Hover (accent control) | `background: accent-wash-strong; border-color: #34505d` | 140ms ease |
| Hover (icon) | Icon colour steps secondary → primary | 140ms ease |
| Pressed | `background: var(--surface-raised-2)`; no movement, no scale | 110ms ease |
| Selected (row) | `background: var(--surface-raised)` + `box-shadow: inset 2px 0 0 var(--accent)` | instant |
| Selected (chip/filter) | Accent wash + accent line + primary text | 140ms ease |
| Disabled | `opacity: 0.42`; `cursor: not-allowed`; no hover response | — |
| Permission-restricted | Disabled treatment + lock icon + explanation in the tooltip | — |

Selected rows never move horizontally; only the 2px inset bar appears. Nothing
scales, shakes, bounces or glows on hover or press.

### 5.4 Transparency

Alpha is allowed in exactly four places:

1. Scrim behind dialogs and menus (`--scrim`).
2. Floating bars over video (voice dock, remote bar, stream control bar).
3. Chips and stats over video (`--overlay-chip`).
4. Captions at the bottom of a video tile.

Alpha is not allowed for cards, rows, buttons or text on the normal ground. No
`backdrop-filter`. No translucent "glass" panels: they cost GPU time while the
host is encoding and they reduce text contrast over video.

### 5.5 Motion

| Token | Value | Use |
| --- | --- | --- |
| `--dur-press` | 110ms | Press feedback |
| `--dur-fast` | 140ms | Hover, chip, toggle, tab |
| `--dur-base` | 180ms | Panel and context transitions, toast entry |
| `--dur-slow` | 220ms | Sheet and dialog entry |
| `--ease-out` | `cubic-bezier(0.22, 0.61, 0.36, 1)` | Entries |
| `--ease-in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` | State changes |

Animate only `background-color`, `border-color`, `color`, `opacity` and
`box-shadow` (colour and opacity only; shadows are never animated themselves).
Permitted transforms, exhaustively: the ≤8px entry offset of a toast, the ≤12px
entry offset of a dialog sheet, and the linear spinner rotation. No other
transform animation, no parallax, no glow, no pulse loops, nothing that runs
while the window is hidden or minimised, and no decorative auto-play.

The only continuous animations in the product are:

- the loading spinner (1s linear rotation, only while loading),
- typing dots (1.2s opacity pulse, three phases, only while someone types),
- the microphone level meter (real levels, re-rendered at ~30fps only while
  the microphone is open and transmitting).

### 5.6 Reduced motion

`prefers-reduced-motion: reduce` and the in-app setting `data-motion="reduced"`
set every duration token to 0ms. The three exceptions above (spinner, typing
dots, level meter) also stop: the spinner becomes a static mark, typing dots a
static ellipsis, and the level meter a static bar. Toasts still appear and
disappear; they simply do not slide. No state change depends on animation to be
understood.

### 5.7 Blinking and attention

No blinking elements except the recording-free LIVE badge, which is static. New
messages and mentions use a dot plus a bold label and a count, never a flashing
row. Window taskbar flashing is handled by Windows, not the interface.

---

## 6. Applying the system

- Any new component must reuse an existing token. If a value is missing, it is
  added to this document first, with a name and a use, before it appears in code.
- Colors are never hard-coded in feature CSS. The single exception is the
  placeholder video backgrounds, which are media, not UI colour.
- The current purple token values must not be mixed with the new values. The
  migration in §2.9 is a single replace; a half-migrated screen is a defect.
- Light theme is not in scope for the initial release. The token set is dark-only,
  matching the PDF and the approved screens.
