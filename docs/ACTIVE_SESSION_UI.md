# Active session UI (M6 redesign)

The active-session pass gives Room voice, Group Voice and Server Voice one
shared visual language without changing the media, streaming or remote-control
protocols behind them. This document records the ownership rules, the compact
dock behaviour and the platform limits that remain.

## Surface ownership

| Destination | Session surface | Camera | Screen sharing | Remote control |
| --- | --- | --- | --- | --- |
| Room (`kind: room`) | `ActiveSession` (`kind="room"`) | Opt-in, off by default | Yes, via `StreamStage` | Yes |
| Group (`kind: messages` with `groupId`) | `ActiveSession` (`kind="group"`) | Opt-in, off by default | Yes, via `StreamStage` | Yes |
| Server voice channel (`kind: server`) | `ServerVoiceSession` | Opt-in, off by default | Never | Never |

`ActiveSession` owns the full microphone, camera, deafen, leave and
remote-control toolbar. `ServerVoiceSession` reuses the voice roster, camera
tiles and controls but never imports `StreamStage` or `ControlPanel`.

The legacy global `VoiceDock`, the sidebar `VoiceCard` and their CSS were
deleted. Nothing hides an unused copy of the dock: the component no longer
exists in the render path.

## Compact dock rules

`SessionDock` reads the active scope from the production stores:

1. Voice `roomId`, otherwise stream `roomId`, otherwise control `roomId`.
2. The destination is resolved from the same room, group and server data used by
   navigation (`src/lib/session/route.ts`).
3. If the current view owns that scope, the dock renders nothing. The full
   surface is the only control set.
4. If the user has navigated away, the dock renders with mute, camera, deafen,
   Return and Leave. The server voice variant never exposes sharing.
5. Hide collapses the dock to a mini restore pill. It does not call `leave()` and
   does not stop streaming or control.
6. Leave is an explicit action in the dock; it is never caused by the dock
   disappearing, a tab changing, or the user visiting another room.

Navigation and tabs do not tear down a session. Room and Group mounts select a
media scope only when no stream or control session is already active for another
scope. A live stream or grant therefore survives visiting another room, the
Home screen, Messages or Settings.

## Visual language

The surfaces use the existing Obsidian Quiet tokens: near-black panels, a single
ice-blue accent, muted status colours, 1px rules, compact mono labels and no
purple or neon. Room and Group show the voice roster and a bottom action bar;
the media stage exists only while someone is sharing (or a camera is on), so an
idle room has no empty media box. Screen sharing starts from the round share
button beside microphone, deafen and camera; that button opens the host setup,
where a window or a whole display is chosen before the Windows picker opens.
Server Voice uses participant tiles and a channel detail rail. Controls meet a
30px compact target inside the session and a 28px target in the floating dock;
the full session is usable down to 940×620.

Camera is a distinct plane in the same visual language. Room and Group show a
camera grid in the stage area when nobody is sharing (that grid is the only
reason the area exists then); with a live stream they show a compact camera
strip below the stage so the screenshare keeps the large area.
Server Voice renders camera tiles in its participant grid. Tiles are labelled
“Camera”, never “LIVE”, and the local camera starts off after every join or
reconnect. Camera tiles use `object-fit: cover` and honest fallback text
(“Camera connecting…” / “Camera off”). Screen sharing remains on `StreamStage`
and remote control remains in `ControlPanel`; neither is merged into camera.

## Tabs and picture-in-picture

Window tabs (M11) and a real second-window Picture-in-Picture surface (M12) are
approved but **not implemented**. Meldrift is currently a single Tauri window.
The compact dock is a routed control bar, not a tab container and not PiP.

M6 makes the session store, not the route, the source of truth so the approved
milestones can render the same session in a tab or another window without
changing the protocol. Until they exist, the compact dock is the only secondary
surface. Closing a tab or PiP must never leave voice or stop a stream when those
surfaces are added.

## Verification

Automated:

- `bun run typecheck` — clean.
- `bun run test` — the full frontend suite, including
  `tests/session-routing.test.ts` for Room, Group and Server destination
  ownership and the M7 voice/camera suites.
- `bun run build` — production Vite build succeeds.

Headless Chrome verification against the running Vite app used the production
Zustand stores for profile, rooms, groups, servers, voice, stream and control.
The video surface used a canvas `MediaStream` so the real `StreamStage` could
display a frame; no WebRTC peer connection was created in this pass.

- 1920×1080 Room voice + sharing + four-person roster + remote-control panel.
- 1280×720 Group Voice + screenshare + group roster and control panel.
- 1024×768 Server Voice, four tiles, no stage or control surface.
- 940×620 Home with the compact dock while sharing and in voice.

The dock run asserted: dock present, full session absent, legacy dock absent,
legacy card absent; Hide left the mini pill and the same voice `roomId`; restore
returned the dock; mute toggled and restored; Return restored the Room view while
keeping the voice room, stream host state and stream room; no legacy dock
returned. These are layout and route-state checks, not a new media test.

### M7 camera pass

The camera pass used the production voice store with synthetic canvas streams
and a browser-simulated camera. It did not create a real camera capture or a
real two-peer video call. It checked: camera defaults off, explicit on/off,
camera alongside voice, camera alongside a live screenshare stage, Group
screenshare/control chrome still present, Server Voice camera tiles with no
stage or control, and camera-off after reconnect. Layouts were captured at
1920×1080, 1280×720, 1024×768 and 940×620. See `verify-screens/m7-*`.

A physical camera, a two-machine call and Windows lock behavior remain
unverified; M9 lock handling is not implemented.

A full Room session was also inspected at 940×620 after the reduced-height
rules: the stage, roster, controls, chat history and composer all remained
visible without overlapping.

Screenshots: `verify-screens/m6-1920-room-stream.png`,
`verify-screens/m6-1280-group-stream.png`,
`verify-screens/m6-1024-server-voice.png`,
`verify-screens/m6-940-compact-dock.png`.

## Remaining limits

- Real two-client audio/video was not re-run for this UI pass. The screenshots
  use synthetic canvas streams; physical camera/WebRTC video is unverified.
- Group screenshare and control now enter the group's media scope. Starting a
  real screenshare still requires a signed-in group member, a live signaling
  connection and the normal capture picker.
- Remote control remains consent-based, host-approved and single-controller.
  The M5 watchdog, focus-loss pause, emergency stop and held-input cleanup are
  unchanged.
- Native tabs (M11) and PiP (M12) are approved but not implemented.
