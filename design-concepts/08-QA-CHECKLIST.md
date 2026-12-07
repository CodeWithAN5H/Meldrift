# Design validation checklist — Obsidian Quiet

Use this before presenting the design for approval and again after each
implementation milestone. Every row is ticked only by observation, never by
assumption. "Prototype" means the connected prototype in
`design-concepts/mockups/app.html`; "Captures" means the PNG references.

Legend: `[c]` captured only (a PNG exists) · `[v]` visually inspected at the
listed size · `[t]` interactively tested in the prototype · `[p]` production-
verified in the real application · `[x]` present in the prototype and captured ·
`[~]` partial or placeholder · `[—]` not applicable · `[ ]` not checked.

A static prototype proves presence, not behaviour. `[p]` is the only level that
means a feature works; it cannot appear before implementation and the M10
verification. See the register in §11.

## 1. Screen coverage

Every screen in `03-INTERACTIONS.md` §2 exists, is reachable and has a
1920×1080 reference.

| Screen | Prototype | 1920 ref | 1280 ref | Notes |
| --- | --- | --- | --- | --- |
| Home (returning) | [x] | [x] stage4 | [x] stage4 | Primary action present |
| Home (new/empty) | [~] fixture | — | — | Needs empty-data state capture |
| Friends — All / Online | [x] | [x] stage5 | [x] stage5 | Presence legend |
| Friends — Pending | [~] filter | — | — | Empty request list is expected |
| Friends — Blocked | [~] filter | — | — | — |
| Add friend dialog | [x] | — | — | Validation + error state |
| Messages — DM list / conversation | [x] | [x] stage5 | [x] stage5 | Simulated conversation |
| Messages — Groups | [~] | — | — | Gated M5c; not implemented |
| Messages — call detail (context) | [x] | — | — | — |
| Rooms — browser + filters | [x] | [x] Stage 7 | [x] Stage 7 | Search, no-match, join/leave simulation |
| Server workspace | [x] | [x] stage4 | [x] stage4 | — |
| Server overview (no channel) | [x] | [x] stage5 | [x] stage5 | — |
| Text channel | [x] | [x] stage5 | [x] stage5 | Mentions, replies, unread |
| Voice channel | [x] | [x] stage5 | [x] stage5 | Participants, states |
| Voice + camera | [x] | [x] stage5 | [x] stage5 | ≤ 3 cameras |
| Game streaming host | [x] | [x] stage5 | [x] stage5 | Simulated stage |
| Stream pop-out | [~] | — | — | Depends on decision #3 |
| Remote control target | [x] | [x] stage5 | [x] stage5 | Request, active, revoked |
| Remote control controller | [~] | — | — | Pointer state; no real input |
| Notifications | [x] | [x] stage5 | [x] stage5 | All kinds, DND |
| Settings — every category | [x] | [x] stage5 | [x] stage5 | Appearance, voice, streaming, notifications, privacy, shortcuts, about |
| Search (overlay) | [~] | — | — | No-results state |
| Command palette | [x] | — | — | Keyboard navigation |
| Context menus / dialogs | [x] | — | — | Destructive confirm |
| Interaction states board | [x] | [x] stage5 | [x] stage5 | — |
| Shortcuts sheet | [~] | — | — | Rendered from `04-…` |
| Offline / reconnecting banner | [~] | — | — | Simulated banner |

## 2. States per critical component

For every component in `02-COMPONENTS.md`, check every state it defines:

| Component | Rest | Hover | Focus | Pressed | Selected | Disabled | Loading | Empty | Error |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Button (each variant) | [x] | [x] | [x] | [x] | — | [x] | [x] | — | — |
| Icon button | [x] | [x] | [x] | [x] | [x] toggled | [x] | [x] | — | — |
| Field | [x] | [x] | [x] | — | — | [x] | — | — | [x] invalid |
| Search | [x] | [x] | [x] | — | — | — | — | [x] no results | — |
| Toggle | [x] | [x] | [x] | — | [x] on | [x] | — | — | — |
| Checkbox | [x] | [x] | [x] | — | [x] | [x] | — | — | — |
| Radio | [x] | [x] | [x] | — | [x] | [x] | — | — | — |
| Slider | [x] | [x] | [x] | dragging | — | [x] | — | — | — |
| Segmented | [x] | [x] | [x] | — | [x] | [x] | — | — | — |
| Nav rail item | [x] | [x] | [x] | — | [x] active | [—] | — | — | — |
| Sidebar channel row | [x] | [x] | [x] | — | [x] active | [x] locked | — | [x] empty | — |
| Context tab | [x] | [x] | [x] | — | [x] | [x] locked | — | [x] unread | — |
| Card | [x] | [x] | [x] if actionable | — | — | — | [x] skeleton | [x] | [x] |
| Avatar | [x] | — | — | — | [x] all presence | — | — | — | — |
| Message row | [x] | [x] | [x] | — | [x] selected | — | [x] sending | [x] deleted | [x] failed |
| Attachment | [x] | [x] | [x] | — | — | — | [x] queued | — | [x] failed |
| Voice tile | [x] | [x] | [x] | — | [x] speaking | — | [x] connecting | [x] camera off | [x] failed |
| Stream badge | [x] | — | — | — | [x] LIVE | — | [x] starting | — | [x] waiting for frames |
| Remote bar | [x] | [x] | [x] | — | [x] active | [x] expired | — | — | [x] rejected |
| Dialog | [x] | — | [x] | — | — | — | [x] submitting | — | [x] error |
| Toast | [x] | [x] paused | — | [x] dismiss | — | — | — | — | [x] error |
| Tooltip | [x] | — | [x] | — | — | — | — | — | — |
| Skeleton | [x] | — | — | — | — | — | [x] | — | — |
| Empty state | [x] | — | [x] action | — | — | — | — | [x] | — |
| Error state | [x] | — | [x] Retry | — | — | — | — | — | [x] |
| Offline banner | [x] | — | — | — | — | — | — | — | [x] |

A `[~]` means the state is represented but not with the final data (e.g. a
fixture label). It is not a pass until it matches the fixture in `03-…` §2.

## 3. Responsive layouts

- [x] 1920×1080 references exist for Home, Workspace, Friends, Messages, Voice,
      Streaming, Settings, Notifications, States.
- [x] 1280×720 references exist for all 13 Stage 6 screens and the Stage 4/5
      screens. Stage 7 visually inspected the Create/Leave/Add friend/Block
      dialogs and the pop-out at 1280; none is production-verified.
- [ ] 1280 is a real layout: rail 56, context 206, rows 42, greeting 30, composer
      42, settings 214 — verified by measurement, not by eye.
- [ ] Each panel collapses in the §4 order of `05-RESPONSIVE.md`.
- [ ] The sidebar icon strip (44px) keeps unread dots and tooltips.
- [ ] No horizontal scrollbar at any supported size.
- [ ] No control is hidden with no alternative path.
- [ ] Text truncates with a visible full value (title/tooltip).
- [ ] Chat measure stays ≤ 720 at every width.
- [ ] Minimum window 1024×640 supports reading and sending without closing panels
      twice.
- [ ] 940×620 renders the emergency layout and a small-window notice.
- [ ] Composer is visible at every supported height (320–1440).
- [ ] Long member/channel names truncate, don't wrap or push actions off row.
- [ ] Windows scaling 125/150/200% changes nothing but the physical size.
- [ ] Dragging the window between displays does not restart the UI.

## 4. Keyboard and focus

- [x] The full shortcut list is documented (`04-KEYBOARD-SHORTCUTS.md`).
- [ ] Every shortcut in the list works in the prototype where simulated actions
      allow it (palette, settings, mute/deafen, panels, search).
- [ ] Focus ring visible on every focusable element; none clipped by overflow.
- [ ] Focus order follows visual order in every screen.
- [ ] Dialogs move focus in, trap it, and return it to the trigger.
- [ ] `Esc` closes menus, then dialogs, then pops history.
- [ ] No shortcut fires while typing in a field (except documented ones).
- [ ] No shortcut joins voice, sends a request, or deletes anything.
- [ ] `Ctrl Alt F12` emergency stop is documented on screen while control is
      active (in the implementation; prototype shows the key chips only).
- [ ] Skip-to-content / landmark navigation works with a screen reader.
- [ ] Keyboard-only path exists from rail → sidebar → content → composer → send.

## 5. Accessibility and contrast

- [ ] Primary 17.36:1, secondary 7.62:1, tertiary 5.13:1 on the app ground
      (14.45/6.34/**4.27** on raised rows); tertiary is never used on raised rows.
      Measured against the built tokens, not only the spec table.
- [ ] Focus indicator ≥ 3:1 against adjacent colours and 2px thick.
- [ ] Selected/unread/disabled states never conveyed by colour alone.
- [ ] Status colours always paired with text or icon.
- [ ] All icon-only buttons have an accessible name.
- [ ] All images and generated placeholders have alt/role text; simulated media is
      labelled in text.
- [ ] Toggles expose `role="switch"`/`aria-checked`; tabs expose
      `role="tab"`/`aria-selected`.
- [ ] Live regions: toasts `role="status"`; errors `role="alert"`; connection
      state announced.
- [ ] Level meter has a numeric label, not only a bar.
- [ ] Presence dots do not flicker their state into the accessible name.
- [ ] Zoom to 200% does not clip text; no two-axis scroll in panels.
- [ ] High contrast mode: hairlines remain visible (borders use token
      `--line` and system colours are honoured where forced).
- [ ] No text over simulated video without a scrim behind it.

### 5.1 Reduced motion

- [ ] `prefers-reduced-motion: reduce` and the in-app setting both stop
      transitions; content remains readable.
- [ ] Spinner becomes a static mark; typing dots static; level meter static.
- [ ] Toasts appear/disappear without sliding.
- [ ] No state depends on an animation to be understood.

## 6. Error recovery

- [ ] Every error state offers Retry and keeps the user's input.
- [ ] Sending a message during offline keeps the text and shows queued.
- [ ] Restore failure offers Retry / Start fresh and never a blank app.
- [ ] Stream start timeout offers Retry/Cancel and no frozen LIVE badge.
- [ ] Call join failure offers Retry and a clear reason.
- [ ] Remote request expiry is visible on both sides.
- [ ] Revocation, expiry and disconnect end control and release input (implemented
      paths; state shown). Windows lock is intended to do the same but has no
      handler yet (gated M9); it must not be ticked.
- [ ] Transfer failure names the cause and offers Retry.
- [ ] No error is a modal that blocks leaving the screen.

## 7. Consistency

- [ ] One radius rule: 12 card, 9 control, 7 chip.
- [ ] One spacing rhythm per screen (compact lists, generous margins).
- [ ] One accent, one set of status colours, across all screens.
- [ ] Same headers, same row heights, same left padding in each screen family.
- [ ] Buttons use the same type sizes and heights everywhere.
- [ ] Empty and error states share one layout pattern.
- [ ] Settings screens share the header + section label + row pattern.
- [ ] No screen is still purple or mixed between old and new tokens.
- [ ] No duplicate component with a different visual language.

## 8. PDF non-negotiables audit

Each row states where the design shows the rule and where it is enforced.

| # | Non-negotiable | Design shows it | Enforced by | Status |
| --- | --- | --- | --- | --- |
| 1 | Never auto-join voice on restore | Restore reopens text; a “Rejoin voice” banner | No client action calls join on start | [x] shown; not production-verified |
| 2 | Mic starts muted, camera off | Voice tile shows muted mic; camera off placeholder | Join defaults | [x] shown; not production-verified |
| 3 | Camera calls ≤ 3 participants | Camera grid; the 3-person voice cap means no fourth camera seat exists | **Implemented** (M7): one camera per voice seat, opt-in. Hardware verification pending | [ ] |
| 4 | Audio-only capacity performance-dependent | “Voice is full” state, not a fixed number | Server configurable capacity | [x] shown; not production-verified |
| 5 | One remote controller at a time | Only one active controller shown; request while another is rejected | Server single grant | [x] shown; not production-verified |
| 6 | Explicit approval + instant revoke | Request card with Approve, red active bar with Stop | Server grant/revoke | [x] shown; not production-verified |
| 7 | Disconnect releases held keys/buttons | “Control ended, input released” note in revoked state | Rust release path | [x] shown; not production-verified |
| 8 | Sensitive permissions never silently restore | Reconnect shows control has ended and must be re-requested | Grant not persisted | [x] shown; not production-verified |
| 9 | Windows lock revokes control | “Window locked — control stopped” state | **Not implemented** — no lock handler; gated M9 | [ ] |
| 10 | Viewers never hear their own audio | Screen-share audio rule copy (“App audio only”) | Enforced radio option | [x] shown; not production-verified |
| 11 | Voice chat excluded from shared audio | Same rule, stated in pre-flight | Radio enforced, not a toggle | [x] shown; not production-verified |
| 12 | No recording in initial release | No recording control anywhere | Not present | [x] shown; not production-verified |
| 13 | No arbitrary transfer size cap | Attachment shows real size/speed; failure names the real constraint | **Proposed only** — no transfer code | [ ] |
| 14 | Windows-first desktop | Native title bar, Windows picker, `Ctrl Alt F12` | Tauri/WebView2 | [x] shown; not production-verified |
| 15 | Avoid unnecessary complexity/overhead | No blur/glow/pulse; budgets in `07-…` | Budgets | [x] shown; not production-verified |

A design can show a rule but only the implementation enforces it: this table is
evidence of intent, not proof of enforcement. Camera (row 3) is implemented but
not hardware-verified; Windows lock (row 9) is approved but **not implemented**;
file transfer (row 13) is approved as M13 but **not implemented**. M10 re-checks
enforcement with tests.

## 9. Prototype honesty

- [ ] Every simulated call, stream, control session and transfer is labelled.
- [ ] No simulated action touches a real device, capture, screen share or
      target window.
- [ ] The prototype never appears signed in or connected when it is not.
- [ ] Data shown is fixture data and changing a control does not claim to persist.
- [ ] “Simulated” labels are readable in the section that shows the thing, not
      only in a footer.

## 10. Unresolved design and technical decisions

| # | Decision | Owner | Status |
| --- | --- | --- | --- |
| 1 | Viewer cap: two vs four | Product + docs | **Resolved**: one host + two viewers (host not counted); code constant is 2; stale docs fixed in M0 |
| 2 | Window tabs | Product | Approved as M11; not implemented |
| 3 | Groups model (new entity vs flagged room membership) | Architecture + product | Approved and implemented as M5c; see `stage8/M5C-GROUPS-AMENDMENT.md` |
| 4 | Picture-in-picture window | Product + engineering | Approved as M12 (real second Tauri window); not implemented (`06` §6.5) |
| 5 | Games as rail item vs Rooms filter | Product | Approved: Games is a separate main navigation destination |
| 6 | Camera in voice (video transceiver) | Engineering | Approved and implemented as M7; physical-camera verification pending (`06` §6.3) |
| 7 | Message editing (`Up` shortcut) | Product | Unbound until the backend supports edit |
| 8 | Light theme | Product | Out of scope for the initial release |
| 9 | Self-hosted TURN verification | Engineering | Open; not verified in M6 |
| 10 | Installer signing | Release | Open; not verified |
| 11 | Windows lock handler (WTS session notification) | Engineering | Approved as M9; **not implemented** yet (`06` §6.4) |
| 12 | Search: in-memory (M5a) and FTS5 migration (M5b) | Product + engineering | Both approved and implemented; M5a remains the offline fallback |
| 13 | File transfer | Product + engineering | Approved as M13; no code yet |
| 14 | Camera performance measurement | Engineering | Not measured; M7 is implemented but hardware/CPU measurement is pending. Do not infer it from voice-only numbers |
| 15 | Font bundling | Engineering | Verified absent from the repo; M1 work |

No item is silently decided by the design. Items 2–5 remain optional; 3, 6, 8, 10
and 11 are gated backend/media/Rust work and cannot be implemented in the visual
milestones. No gated item may be marked `[p]` before M10.

## 11. Verification register (captured / inspected / tested / production)

| Level | What it means | Status |
| --- | --- | --- |
| Captured | 26 PNGs in `stage6/` and `stage6/responsive/` | Done |
| Visually inspected | Rooms, Overview, Remote, Search, Groups, Text, Camera, Palette, Create, Leave, Add friend, Block and the pop-out at 1920; Rooms, Groups, Overview, Remote, Text, Camera, Search, Palette at 1280; Stage 7 added the remaining four dialogs and the pop-out at 1280 and recaptured Rooms at 1920/1280 | Done (evidence: `stage6/AUDIT.md` §6 and `stage7/VALIDATION.md` §2) |
| Interactively tested | Hash routes, rail/tiles, palette, settings keys, `Esc` origin, toggles, chips, radios, dialog actions/toasts, room search/no-match/join/copy simulation, palette/search keys | Done in the prototype only; `Ctrl Shift M`/`Ctrl D` and the focus trap remain unavailable or unverified |
| Production-verified | Any behaviour in the real Tauri application | **None** — the prototype is static fixtures |

Consequently no row in this checklist is `[p]`, and no functional claim may be
made from a static prototype screen.

## 12. What this checklist does not cover

- Real two-PC, NAT, TURN, physical-microphone and Windows 10 behaviour (see the
  manual cross-PC checklist in `docs/M6_VERIFICATION.md`).
- Production behaviour of the redesign after implementation (see
  `07-PERFORMANCE.md` §7).
- The final icon and app name (temporary placeholders by design).
