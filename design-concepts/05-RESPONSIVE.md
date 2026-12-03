# Responsive layout — Obsidian Quiet

The primary design is 1920×1080. The validation layout is 1280×720, and it is a
**real layout**, not a scaled screenshot of 1920: the rail narrows, the type scale
steps down, rows tighten and some panels shrink. Both are approved references in
`stage4/` and `stage5/`; the 1280 versions for the new screens are in
`stage6/responsive/`.

The application must also survive the window minimum and Windows scaling. Section 6
defines the collapse order, section 8 the exact limits.

---

## 1. Breakpoints

| Breakpoint | Range | Grid used | Panel mode |
| --- | --- | --- | --- |
| `wide` | ≥ 1600px | 1920 grid | All panels open by default; context 232, members 232 |
| `standard` | 1400–1599px | 1920 grid with reduced gutters | Context 232, members 232 |
| `compact` | 1025–1399px | 1280 grid | Rail 56, context 206, members 206, rows 42 |
| `minimum` | 940–1024px | Emergency layout | Rail 56, sidebar collapses to icon strip 44, context closed, members closed, page padding 24 |
| `unsupported` | < 940px | — | The window refuses to go below 940×620 (Tauri config); content does not need to work here |

The application currently declares a 940×620 minimum window. The design **does not
raise** the minimum (a forced larger minimum would break multi-monitor docking on
smaller displays), but it stops promising a usable layout below 1024×640. Between
940 and 1024 it degrades in the documented way in §6.4, with a non-blocking notice
at 940–1023: “This window is small; chat stays usable and the composer is visible.”

CSS breakpoints are written with `min-width`/`max-width` on the window container
element, not on `body`, so a second window tab in a smaller host doesn't inherit the
wrong layout (single-window app, one document, same rules apply).

---

## 2. The 1920 layout

```
title bar            40
rail 64 | sidebar 232 | workspace | context 232 (members)
                       main column max 1180, chat measure 720
voice dock 46 over content when active
page gutters 56 on Home 1080 content column; 40 elsewhere
grid gap 20; cards radius 12; rows 48; composer 46
```

- Workspace padding 32×40 (Home uses 56 left/right for the hero header card).
- Chat list: fixed right edge of the main column, 720px measure; the rest is
  whitespace rather than stretching messages.
- Home grid: hero header full width; then 3-column row of cards (Continue, Activity,
  Favourites) at 1920.

## 3. The 1280 layout (real adaptation)

| Element | 1920 | 1280 | Why |
| --- | --- | --- | --- |
| Rail | 64 | 56 | Frees 8px; 18px icons still fit with 14px padding |
| Sidebar | 232 | 232 (kept) | Channel names need it; collapsing here would force extra clicks |
| Context / members | 232 | 206 | Avatars stay 30px; names truncate first |
| Title bar | 40 | 40 | No change |
| Page gutters | 56 / 40 | 32 | The 1180 column shrinks naturally |
| Page title | 17 | 15.5 | One step |
| Greeting display | 38/41 | 30/33 | Two steps; header card padding drops 24→18 |
| Hero card height | 212 | 176 | Bottom media strip shortens |
| Card padding | 20 | 16 | — |
| List row | 48 | 42 | Compact lists; hit target still ≥ 42 |
| Avatar in rows | 30 | 28 | — |
| Chat message text | 13.5/1.6 | 13/1.55 | Measure still 720 |
| Composer | 46 | 42 | — |
| Voice dock | 46 | 44 | Icons 18→16 |
| Voice tile label | 12.5 | 12 | — |
| Stream stats cards | 3-up | 2-up + “More” | Space |
| Members grid | 3 columns | 2 columns | Friend profile contacts |
| Settings columns | 240 + content | 214 + content | Reflows to 3 compact columns for controls |
| Home card grid | 3-up | 2-up, third wraps under | Never horizontal scroll |
| Home text chat preview | 3 rows | 2 rows | — |
| Server overview | hero + 3 columns | hero + 2 columns | — |

The complete 1280 measurements are in `stage5/README` and `stage6` captures; this
table is the contract.

### 3.1 What specifically steps down at 1280

1. Display greeting 38 → 30 and its line height 41 → 33.
2. Page title 17 → 15.5; section titles 15 → 14.
3. Body 13.5 → 13 (chat), metadata 10.5 → 10.
4. Rail 64 → 56 and its brand mark 27 → 24; tile 38 → 34.
5. Context and members 232 → 206; avatars 30 → 28.
6. Rows 48 → 42; panel header 52 → 48.
7. Page gutters 56 → 32; grid gap 20 → 16.
8. Voice dock 46 → 44 with 16px icons.
9. Home hero 212 → 176; card padding 20 → 16.
10. The title bar buttons 26px and their hit areas stay (≥ 26 plus 6px gap).

Nothing that is essential changes size below 12px; text never drops below 10px
(micro labels) and never below 11.5px in body roles.

---

## 4. Panel collapse order

When the window shrinks below the `compact` range, panels collapse **in this order**
and only then, one step at a time, each with a visible toggle remaining:

1. In the compact range (1025–1399) **all panels stay open**: members and context
   use 206px and the 1280 reference shows them.
2. **Members panel** closes first, only below 1024. The context identity moves to
   the channel header (“Members 8” button) and the list is one click away.
3. **Context panel** closes next, below 1024 and before the sidebar strip; the same
   content is reachable from the header button and the row menu.
4. **Sidebar** collapses to the 44px icon strip below 1024. Channel icons keep a
   tooltip and unread dots; the user can expand it manually.
5. **Rail** never hides; it is the only always-present navigation.
6. **Voice dock** never hides, but it compresses: the channel name truncates, the
   latency value hides below 1100, and the leave button remains.

The main column never drops below **764px**. Below that, the sidebar overlays the
workspace instead of pushing it, and context/members never open into a main column
narrower than 764.

A panel that the user has manually collapsed is **not reopened** by resizing; the
system remembers explicit choices per window state and only auto-collapses, not
auto-expands (auto-expanding would surprise the user and reflow content mid-typing).

### 4.1 Sidebar icon strip

44px wide, each item 30px tall with an 18px icon, grouped by category with 1px
separators and 6px gaps. Sections show a count dot. Hover reveals the label in a
tooltip. Clicking the collapse control (or `Ctrl Shift S`) restores the 232px
sidebar. The strip is a real mode of the sidebar component, not a separate screen.

---

## 5. Scrolling and truncation

1. **Only one vertical scroll region per panel.** The rail, title bar and voice dock
   never scroll vertically. Panels scroll independently; the page itself does not
   scroll in the workspace destination (Home scrolls its own content column).
2. **Chat scrolls the message list**, not the header or composer. The composer
   grows to 40% of the panel height, then the text scrolls.
3. **No nested scrolling**: a members list does not scroll inside a scrolling
   panel; a dialog body is the only scroller.
4. **Text truncation**: names, channel names, server names, file names and
   notification text truncate with `…` and expose the full value in a title or
   tooltip. Truncation always happens in the flex child, never by hiding overflow
   on the row container (which would clip the actions).
5. Sidebar channel names truncate at 40 characters before the badge, never wrap.
6. The scrollbar is 6px wide, `#1a1e24` with a `#2a2f37` thumb, visible on hover
   or while scrolling, hidden at rest only when the pointer is elsewhere
   (Windows default respects “always show scrollbars”; the app follows the system
   setting and falls back to auto-hide).
7. Scroll position is preserved per screen and per conversation for the session;
   it is not persisted across launches.

## 6. Window sizes

### 6.1 Minimum usable window — 1024×640

At 1024×640 the layout is: rail 56 + sidebar icon strip 44 + workspace 924. The
workspace shows the chat measure (720) plus 32px gutters. The composer is 42px and
visible; the header shows the channel and a members button. This is the documented
minimum for the **design**; it is not enforced by a runtime check.

At the actual 940×620 Tauri floor the same rules hold with main 840
(940 − 56 − 44); the sidebar, when expanded, overlays the workspace with a scrim
and first click inside the workspace closes it. The composer and the header
members button stay visible; nothing essential is hidden.

### 6.2 Tauri minimum — 940×620

Between 940 and 1024 the layout keeps the 1024 rules but permits the sidebar strip
to be expanded manually (which overlays rather than pushes at this size) and shows the
“Small window” notice. The window cannot be resized below 940×620.

### 6.3 Below the minimum

No layout is promised below 940×620. The window cannot reach it, so this is a
non-case; the app never needs to draw content below it.

### 6.4 Emergency adjustments at 940–1023

- Sidebar expanded → overlays the workspace with a scrim (width 232) and does not
  push the main column. First click inside the workspace closes it.
- Members and context stay closed; their buttons remain in the header.
- Page gutters drop to 24, card padding to 12, rows stay 42.
- Voice dock hides the latency and stream-share entry, keeps mic/deafen/leave and
  a “Share” item in the overflow menu.

---

## 7. Stream pop-out and picture-in-picture

The stage’s pop-out is a window tab mode, not a separate window: the stream fills
the workspace, the context panel becomes the stream chat (340), and the rail stays.
A picture-in-picture window (proposed; not implemented) is a separate Windows
window (always-on-top, resizable by its own edges); it shows the stage only, with a
32px bar (name, viewers, restore, close). It is independent of the main window size, and it is never the only place a
stream is visible. The main window shows a dock chip while PiP is open.

---

## 8. Multi-monitor and Windows scaling

1. The window may span displays. The layout uses logical pixels, so the breakpoints
   are evaluated against the **current** window width in logical pixels, not the
   physical size of the display. Moving a 1280-wide window to a 150% display keeps
   the 1280 layout (the window is still 1280 logical pixels wide).
2. Windows scaling is not applied twice: CSS pixels already include it; no
   `zoom` is applied by the app.
3. No element has a fixed physical size. Video letterboxes rather than stretches;
   the camera tile uses `object-fit: cover` with a 16:9 box that can collapse to
   4:3 at narrow widths (the tile keeps its aspect ratio and the grid reflows).
4. Drag regions in the title bar work on all monitors and at every scaling. The
   window controls stay 26px and in the right extent.
5. The app does not reposition itself on monitor changes; it keeps its logical size
   and position when the display changes.
6. DPI changes while dragging between monitors re-render, not restart.

---

## 9. Test matrix

| Case | Size | Expected |
| --- | --- | --- |
| Primary | 1920×1080 @100% | Approved reference; matches `stage4/` & `stage5/` |
| Validation | 1280×720 @100% | Real compact layout; all panes usable; no clipped controls |
| Standard laptop | 1536×864 @100%, @125% | 1920 grid with reduced gutters at 1536; compact at 1229 logical (125%) |
| Small laptop | 1366×768 @100% | Compact grid; chat reachable |
| Minimum | 1024×640 @100% | Icon-strip sidebar, closed panels, composer visible |
| Minimum + scaling | 1024×640 logical @150% (1536 physical) | Same as 1024×640 logical |
| Emergency floor | 940×620 logical | §6.4 layout + small-window notice (the window cannot go below it) |
| Tall chat | 1080×2400 (portrait monitor) | Composer stays at the bottom; chat list scrolls; no stretched rows |
| Ultra-wide | 3440×1440 | Home column capped at 1180; chat measure 720; context pinned right |
| Narrow resized drag | 1920 → 1024 | Panels collapse in the §4 order; no horizontal scrollbar in the rail |
| Panel toggles | 1920; each panel closed in turn | Workspace remains ≥ 764px; chat measure keeps 720 until the space runs out |
| Settings | 1280 | Category rail 214 + content; controls wrap to 3 columns |
| Stream pop-out | 1280 | Stage + 300 stream chat; stats 2-up |
| PiP | Any | Separate window 480×270 default, resizable; restores to the stage |

The 1280 validation is required for **each** new screen: Home, Friends, Messages,
Groups, Rooms, Server Overview, Text, Voice, Voice+Camera, Streaming, Pop-out,
Remote, Notifications, Settings, Search, Palette. The stage-6 captures in
`stage6/responsive/` are the evidence.

## 10. What must not happen

- No horizontal page scrollbar at any supported size.
- No control hidden without another way to reach its action.
- No text smaller than 10px; no body text below 11.5px.
- No fixed pixel height that clips at scaling (rows use `min-height`, not `height`,
  except deliberate control heights that fit the type).
- No layout that relies on hover to be usable (hover reveals, it never enables).
- No layout that shrinks the 1920 design with `transform: scale()`.
