# Voice and camera (M3, camera M7)

Room voice, Group Voice and Server Voice are real WebRTC sessions between
signed-in Meldrift clients. The signaling service relays negotiation messages;
audio and camera video travel peer-to-peer (or through a TURN relay you
configure). Nothing in the UI simulates a participant, a level, a speaking
state, a camera frame or a connection.

Camera is **opt-in and off by default**. Joining, reconnecting, restoring the
app or changing devices never opens it. It shares each existing voice peer
connection through one additional video transceiver; screensharing remains a
separate video-only peer connection and the two do not stop each other.

> Verification boundary: camera behavior has been exercised with deterministic
> fake media and a browser-simulated device. A physical camera and a
> multi-machine call have not been verified and must not be claimed. See
> “Verified behaviour”.

## Architecture

```
microphone ──getUserMedia──► gain ──► analyser (local meter, speaking)
                                 └──► MediaStreamDestination ──► Opus ──► DTLS-SRTP ──► peer
camera ──getUserMedia({video})──► video transceiver (same peer connection) ──► H.264/VP8 ──► peer
peer ──DTLS-SRTP──► remote audio track ──► <audio> element (audible)
                                └──► analyser (remote speaking)
peer ──DTLS-SRTP──► remote video track ──► camera tile only (no audio element, no meter)
```

- **Stack:** WebView2 is Chromium, so it provides WebRTC, Opus, ICE, DTLS-SRTP,
  echo cancellation (AEC3), noise suppression and automatic gain control. Voice
  therefore runs in the WebView rather than in Rust. A `webrtc-rs` + `cpal` +
  audio-processing stack would add a second WebRTC implementation, native
  device hot-plug code and extra threads for no quality benefit.
- **Topology:** full mesh, one `RTCPeerConnection` per remote participant, up to
  **3 participants including the host**. The server enforces the same cap for
  voice and camera, so a session cannot have more cameras than people in the
  mesh. More people would require an SFU.
- **Codec:** Opus, mono, 48 kHz. Sender `maxBitrate` is 48 kbps per stream and
  DTX is enabled, so silence costs almost nothing. Audio is not re-encoded by
  the app; Chromium's media pipeline does capture → encode → send and receive →
  decode → play without blocking the UI thread.
- **Processing:** the capture request sets `echoCancellation`, `noiseSuppression`
  and `autoGainControl` from Settings. No extra JavaScript noise gate or
  compressor runs on top, so there is only one processing chain.
- **Offer direction:** the participant who joins later offers to everyone
  already in the channel; existing participants answer. This removes glare
  without perfect negotiation. A duplicate join replaces the existing voice
  membership, so there is exactly one peer per person.
- **Capture lifecycle:** leaving voice, switching rooms, signing out, app close
  and a microphone `ended` event all stop capture and close peers. Rejoining
  creates a fresh capture stream and fresh connections; no duplicate microphone
  streams accumulate.
- **Camera lifecycle:** `CameraEngine` opens video-only `getUserMedia` on an
  explicit camera toggle and never as part of join. The track is attached with
  `replaceTrack` to the reserved video sender, so toggling it does not
  renegotiate microphone audio or a screen stream. Stop, leave, socket loss and
  reconnect all stop the camera; the next join advertises `camera:false` and the
  user must turn it on again. Permission denial, a missing/busy/unplugged camera
  and a camera track ending leave it off with a real error message, never a
  placeholder preview.
- **Camera UI:** camera tiles are labelled “Camera”, not “LIVE”, and are
  rendered apart from the stream stage. Room and Group show a camera stage when
  nobody is sharing, and a compact camera strip under a live stream. Server
  Voice shows camera tiles with no stage, screenshare or remote control. At most
  three camera tiles exist by construction.
- **Screenshare coexistence (M4):** game streaming uses separate video-only
  peer connections and does not reuse the voice peer's camera transceiver.
  Starting, stopping or switching a stream does not renegotiate voice, camera or
  audio; spectators do not need to be in the voice channel. See
  `docs/STREAMING.md`.

## Signaling flow

All voice messages use the authenticated WebSocket (`/ws?token=…`) defined in
`shared/protocol.ts`.

| Direction | Message | Meaning |
| --- | --- | --- |
| client → server | `voice.join { roomId }` | Join the room's voice channel |
| client → server | `voice.leave { roomId }` | Leave it |
| client → server | `voice.state { muted, deafened, speaking, camera }` | Broadcast state changes; camera is independent |
| client → server | `voice.offer { roomId, to, sdp }` | Offer to one voice participant |
| client → server | `voice.answer { roomId, to, sdp }` | Answer one participant |
| client → server | `voice.ice { roomId, to, candidate }` | Trickle ICE candidate |
| server → client | `voice.joined { roomId, selfId, participants }` | Joined; roster of everyone else |
| server → client | `voice.left { roomId }` | You left (or were removed) |
| server → client | `voice.participant.joined / left / state` | Roster changes |
| server → client | `voice.offer / answer / ice { from, … }` | Relayed signaling |
| server → client | `voice.error { error }` | Rejected or invalid request |

Typical join:

```
A: voice.join ─► server (roster empty) ─► voice.joined []
B: voice.join ─► server (roster [A])    ─► voice.joined [A]
                                     └──► voice.participant.joined(B) to A
B: voice.offer(A) ─► server ─► A
A: voice.answer(B) ─► server ─► B
both: voice.ice ⇄ (trickled), DTLS handshake, media flows
```

Server-side rules for every signal:

1. The socket is authenticated and the user is a member of the room.
2. The sender is currently in that room's voice channel on this socket.
3. The target is currently in the same voice channel (not just the room).
4. The target is not the sender; room IDs and user IDs are bounded in length.
5. SDP ≤ 60,000 characters; ICE `candidate` ≤ 2,000; malformed candidates are
   rejected.
6. At most 240 voice signals per socket per 10 seconds.
7. A user can only be in one voice channel at a time; joining another room's
   channel leaves the previous one.
8. Voice membership is in-memory and disappears when the socket closes. It is
   separate from persistent room membership.
9. Camera state is authenticated participant state. The Bun service keeps it in
   memory; the Cloudflare adapter persists it with the voice roster so a Durable
   Object eviction does not invent a camera-on participant.

Both adapters default camera to `false` and accept only `event.camera === true`
as on. A client that omits the field is treated as camera-off.

The service never decrypts or carries media. SDP contains connection metadata,
not audio or video.

## ICE configuration (STUN/TURN)

Signed-in clients fetch `GET /api/voice/ice`, which returns the ICE servers and
the participant cap. TURN credentials are only returned to authenticated users,
never in public client configuration or logs.

Server environment variables (all optional):

| Variable | Default | Meaning |
| --- | --- | --- |
| `MELDRIFT_STUN_URLS` | `stun:stun.l.google.com:19302` | Comma-separated `stun:`/`stuns:` URLs |
| `MELDRIFT_TURN_URLS` | none | Comma-separated `turn:`/`turns:` URLs |
| `MELDRIFT_TURN_USERNAME` | none | TURN username |
| `MELDRIFT_TURN_CREDENTIAL` | none | TURN password / static credential |
| `MELDRIFT_TURN_SECRET` | none | coturn `static-auth-secret`; preferred, because each response mints a short-lived `expiry:userId` credential |
| `MELDRIFT_TURN_TTL_SECONDS` | `1800` | Lifetime of a minted credential (clamped to 60 s – 48 h). This is also how long an already-issued credential keeps relaying after the gate stops issuing, so keep it short. |

With `MELDRIFT_TURN_SECRET` the client is told `expiresAt` with its ICE servers
and refetches a couple of minutes before it lapses, so a long session never
starts a new peer connection with a dead credential. Existing peer connections
keep the configuration they were created with.

The Cloudflare adapter can use Cloudflare Realtime TURN instead, with
short-lived credentials minted per request and usage gates; it is off by
default because relay traffic is billed. See `docs/SERVER_CONTRACT.md`.

The client merges these with optional per-device overrides in **Settings →
Audio → Voice network**: a STUN URL, a TURN URL, username and credential. Bad
schemes are ignored; an invalid relay URL does not break calling.

Development defaults are enough when both peers are on the same LAN or on
friendly NATs. They are **not** enough for every network: two peers behind
symmetric NAT or restrictive corporate firewalls need TURN.

### Self-hosted coturn example

```conf
# /etc/turnserver.conf
listening-port=3478
tls-listening-port=5349
fingerprint
lt-cred-mech
user=meldrift:change-me
realm=turn.example.com
external-ip=203.0.113.10
min-port=49160
max-port=49200
```

Then start the service with:

```bash
MELDRIFT_TURN_URLS="turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp" \
MELDRIFT_TURN_USERNAME="meldrift" \
MELDRIFT_TURN_CREDENTIAL="change-me" \
MELDRIFT_DATA=./data/meldrift.db bun run start
```

For production, use coturn's time-limited credentials (`use-auth-secret` plus a
shared secret) and rotate them; static credentials are fine for a private friend
group but are long-lived bearer secrets. Serve `turns:` (TLS) when clients may be
behind firewalls that block UDP.

### Ports and firewall

| Port | Protocol | Purpose |
| --- | --- | --- |
| 8787 | TCP | Signaling HTTP/WebSocket (put TLS in front for the internet) |
| 3478 | UDP + TCP | STUN/TURN |
| 5349 | TCP + UDP | TURN over TLS (recommended) |
| 49160–49200 | UDP | TURN relay range (coturn `min-port`/`max-port`) |

Open the relay range in both the host firewall and any cloud security group. If
the coturn host is behind NAT, set `external-ip` correctly or relayed candidates
will be unusable.

## Bandwidth and hosting cost

Per participant stream: 48 kbps Opus ceiling plus IP/UDP/SRTP overhead, roughly
**55–70 kbps**; DTX makes silence much cheaper. Approximate totals:

| Situation | Upstream per client | Server bandwidth |
| --- | --- | --- |
| 2-person call, direct P2P | ~60 kbps | none (signaling only) |
| 4-person mesh, direct P2P | ~180 kbps | none |
| 8-person mesh, direct P2P | ~420 kbps | none |
| All streams relayed by TURN | same client bandwidth | ~2× the media rate (in + out): ~0.5 Mbps for 4 people, ~1 Mbps for 8 |

Data volume is small compared with video: a relayed one-hour 2-person call is
roughly 50 MB of TURN traffic; an eight-person fully relayed hour is a few
hundred MB. TURN hosting is therefore a modest but real cost (egress and a
public IP), and Meldrift does not bundle or pay for a relay. Meldrift itself
stays free; whoever runs the TURN server pays for that traffic. If you only use
direct P2P, the signaling service costs almost nothing beyond the SQLite host.

## Windows behaviour

- WebView2 shows its microphone permission prompt on the first join. Allowing it
  grants the WebView2 profile access; denying it is reported as a real capture
  error and voice is not joined.
- The camera permission prompt appears only after the user presses the camera
  button. Denying it leaves voice connected and the camera off.
- WebView2 uses the Windows default communications device unless a device is
  selected. Device removal fires `devicechange`; Meldrift falls back to the
  default microphone and says so, and a running capture ending leaves voice
  rather than pretending to transmit.
- There is no camera device picker yet: the platform default camera is used.
  Unplugging it ends the track and turns the camera off. Selecting a specific
  camera is future work.
- Windows lock handling (stop camera/screenshare/control, keep voice audio)
  is approved for M9 but **not implemented**. Do not claim lock-safe capture.
- Output selection uses `HTMLAudioElement.setSinkId` when WebView2 supports it.
- The app can be minimised while in voice; audio continues because capture and
  playback live in Chromium's media pipeline, not in React.

## Verified behaviour

Two independent native release clients on one Windows machine (separate
WebView2 profiles and app-data folders) against a local signaling server:

- both joined the same room and voice channel;
- capture opened on both (the available microphones were virtual and silent);
- with synthetic 440/660 Hz input through the app's real capture graph, each
  side decoded the other's tone (measured **662 Hz** and **439 Hz**), proving
  bidirectional audio rather than just a connected peer;
- mute stopped inbound energy and the speaking indicator; unmute restored both;
- deafen muted the remote audio element while RTP kept arriving;
- leave/rejoin left exactly one live peer and one participant per side;
- killing the signaling server showed `Reconnecting…` on both, and after restart
  both rejoined and audio resumed.

Automated coverage lives in `server/test/voice.test.ts` (authorization,
routing, limits, cleanup, camera state), `cloudflare/test/durable.test.ts`
(Cloudflare camera state and roster restoration), `tests/voice.test.ts` (ICE
parsing, speaking hysteresis, mesh offers, video transceiver/track replacement,
buffering, cleanup, deafen/volume) and `tests/camera.test.ts` (opt-in capture,
late permission results, unplugged tracks, errors).

## M7 camera verification

Performed in this slice:

- deterministic browser-simulated media and fake `getUserMedia` tests for
  opt-in, stop, permission denial, missing camera, unplugged track and a late
  capture result;
- server and Cloudflare tests for default-off camera, independent camera/mute
  state and persisted roster;
- headless Chrome layouts using the production stores and synthetic canvas
  streams at 1920×1080, 1280×720, 1024×768 and 940×620.

Not performed:

- a physical camera or real WebRTC video between two machines;
- a real camera alongside a real screenshare and real remote control;
- Windows lock behavior (M9).

The synthetic stream proves layout and store state, not camera hardware. Treat
physical-camera support as implemented but not hardware-verified until the
manual two-machine checklist is run.

## Known limitations

- Mesh only, three people including the host, no SFU.
- No bundled TURN; strict NATs require your own relay.
- No camera device picker; the platform default camera is used.
- No per-participant volume, recording, spatial audio, or manual Opus tuning.
- Speaking detection is threshold-based, not voice-activity ML.
- Push-to-talk requires window focus.
- Two-machine, real-microphone and real-camera verification has not been
  performed; see `docs/STATUS.md`.
