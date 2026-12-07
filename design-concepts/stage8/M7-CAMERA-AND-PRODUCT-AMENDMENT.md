# M7 Amendment — Camera and approved product decisions

**Status:** approved 2026-12-07. M7 implementation proceeds on `deepseek/redesign`.
**Scope:** camera media, Windows-lock expectations, Games placement, window tabs,
PiP, file transfer and leave guarantees. This amendment supersedes only the
specific Stage 8 gates named below. It does not turn Servers, Groups and Rooms
into one another and does not authorise Cloudflare deployment.

## 1. Camera

Approved for Room Voice, Group Voice and Server Voice.

- Camera is **opt-in and off by default** on join and after a reconnect.
- Enabling and disabling the local camera are explicit actions. Nothing enables
  the camera during join, restore, reconnection or device recovery.
- Camera and screenshare are independent planes: a stream host can share a
  screen while any participant, including the host, uses a camera; stopping one
  does not stop the other.
- The camera is one additional video transceiver on the existing per-peer
  `RTCPeerConnection`. No second peer connection, SFU or paid media service is
  introduced.
- The effective voice/group cap remains the camera cap: at most three cameras
  in a session, because at most three people can be in the voice mesh.
- Server Voice gains camera but remains without Room-style screenshare, stream
  hosting and remote control.
- Group Voice keeps its approved screenshare and consent-based remote-control
  handoff alongside camera.
- Camera permission denial, a missing camera, a camera that disappears, a
  failed capture and a network reconnect all leave the camera off with an
  honest state; they never fall back to a simulated image.

## 2. Persistent Groups reminder

Groups remain persistent private conversations with text, voice, screenshare
and consent-based remote-control handoff. Group camera is M7, not a new
conversation kind. A Group has no channels and is not a Server. Servers retain
Text/Voice channels; Rooms remain temporary sessions. A future window tab or PiP
surface must render the existing kind, not merge them.

## 3. Windows lock

Approved behavior for M9:

- Locking Windows revokes an active remote-control grant immediately and
  releases every held key and mouse button.
- Camera capture and screenshare capture stop on lock.
- Voice audio behavior must be explicit: the implementation must not silently
  keep a camera or capture surface alive, and must not claim audio behaviour it
  has not verified. The planned behavior is to keep the voice connection and
  audio path safe while sensitive capture is stopped.
- Unlocking does not silently restore remote control, camera or screen capture.
  Each requires a new explicit user action.
- This remains **not implemented** until M9; no claim is made here.

## 4. Games placement

The Games library is a **separate main navigation destination**, not a Rooms
filter and not a Home-only card. It remains backed by the existing game library;
this decision changes placement, not the data source.

## 5. Window tabs (M11)

Approved:

- Multiple open destinations in a tab strip.
- Each tab keeps its own navigation state and restores after restart.
- Recently closed tabs are available where practical.
- Closing a tab must not disconnect voice, stop streaming or revoke a valid
  control grant. Only an explicit Leave disconnects the session.
- Restore never auto-joins voice and never auto-enables camera.

This is **not implemented** and is M11.

## 6. Picture-in-picture (M12)

Approved:

- A separate movable and resizable floating Tauri window, not an in-window
  imitation.
- Optional always-on-top.
- The live stream remains visible while navigating other destinations.
- Closing PiP must not stop the stream, leave voice or revoke control.
- Multi-monitor/DPI behavior and native-window verification are part of M12.

This is **not implemented** and is M12.

## 7. File transfer (M13)

Approved:

- Available in DMs, Groups, Server Text channels and Rooms.
- P2P first, with no mandatory paid hosting service.
- Real progress, pause/resume, interrupted-transfer handling and explicit
  failure reasons.
- Recipient safety: explicit acceptance, visible name/type/size, no automatic
  opening, and temporary-file cleanup.
- No arbitrary application-level size cap; disk safety is an explicit policy,
  not a hidden product cap.

This is **not implemented** and is M13.

## 8. Leave behavior

Approved cross-cutting behavior:

- Leaving is an explicit action with the correct confirmation where the
  destination requires it; an owner who cannot leave uses the documented
  delete/transfer path rather than a silent failure.
- Leaving a voice session revokes any control grant held by that user and
  releases held input.
- Changing tabs, navigating destinations, hiding the compact dock or closing a
  PiP surface never constitutes leaving and never disconnects voice.
- The existing M6 explicit Leave and session-ownership work is the baseline;
  M11 and M12 must preserve it.

## 9. Verification boundary

M7 camera verification must distinguish:

- browser-simulated media (fake `getUserMedia`/canvas tracks, deterministic
  signalling tests);
- an actual camera on the development machine, if available;
- multiple physical machines, which are not claimed unless actually run.

A green peer-connection state, a fake preview or a unit test is not a claim that
a physical camera works. The final M7 report will list exactly what was observed.
