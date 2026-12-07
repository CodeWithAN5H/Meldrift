# M5c Amendment — Private Groups, Group Messages and Group Voice

**Status:** approved and implemented in this slice; camera amended 2026-12-07.
**Amendment:** `M7-CAMERA-AND-PRODUCT-AMENDMENT.md` supersedes the “Group video
deferred to M7” and “no camera tiles” statements below. Group camera is approved
and implemented as part of M7; the rest of this document remains in force.
**Scope:** activates the previously gated M5c Groups milestone and resolves the
Group Voice contradictions in the earlier M5d report. It does not authorize
Groups to become Servers or Rooms, and does not otherwise relax the Stage 8
gates. At M5c it did not authorize camera video; the 2026-12-07 M7 amendment
now does, so the original “Group video deferred” wording below is historical.

## 1. Authority and earlier gates

Stage 8 gated Groups on product and architecture approval (`FINAL-REVIEW.md`
C5) and specified the basic model in `06-FEASIBILITY.md` §6.1. The user has now
approved the M5c scope in this conversation. That approval covers:

- private, invitation-only Groups inside Messages;
- persistent Group text history;
- Group Voice;
- screen sharing during Group Voice;
- remote-control handoff during Group Voice, using the existing explicit
  consent, one-controller and revocation rules;
- no channels, no Server-style roles, no offline/local-only hosting;
- Group video was deferred to M7. M7 is now implemented: opt-in Group camera
  runs on the existing voice peer. The deferral is superseded, not erased.

The M5d report said “streaming stays Room-only.” That sentence was accurate for
the M5d slice and for Server Voice channels, but it must not be applied to
Groups. This amendment supersedes it **only** for Group Voice: Group Voice may
use the existing stream and remote-control plane. Server Voice channels still
cannot stream or grant control, and Room behavior is unchanged.

## 2. Product model

A Group is a persistent private conversation with up to the deployment's
existing voice/group cap, including its owner. The default is three people,
matching the established product rule and the WebRTC mesh bound; a deployment
that deliberately raises `maxVoiceParticipants` also raises the Group cap. No
new arbitrary capacity number is introduced.

| Concept | Rule |
| --- | --- |
| Identity | `groups` row with owner, name and timestamps |
| Membership | `group_members`; owner plus invited members only |
| Roles | No Server-style roles. `groups.owner_id` identifies the owner. |
| Invitations | Owner-created, single-use, expiring, high-entropy token |
| Messages | Persistent rows in the existing `messages` table with scope `group` |
| Group Voice | Ephemeral session keyed by the Group id; not part of history |
| Screen share | One active stream per Group; any current Group member who is in Group Voice may host it |
| Remote control | Only the current stream host can enable/approve/revoke; one controller; existing safety rules |
| Ownership transfer | Not implemented |
| Channels | Not implemented; a Group never has channels |
| Video | Not implemented at M5c; **implemented as opt-in M7 camera** (2026-12-07) |

The owner cannot leave; they must delete the Group. Members can leave. The
owner can delete the Group, which removes its messages, memberships and
invites after stopping live Group Voice and any stream/control session.

## 3. Invitation security

An invitation is **not** the Group id and is not stored in plaintext.

- 24 random bytes are encoded as a URL-safe token and returned once.
- Only its SHA-256 hash is stored in `group_invites.token_hash`.
- Tokens expire after seven days and are single-use (`used_by`, `used_at`).
- Creating a new invitation invalidates the previous unused invitation for
  that Group, limiting the number of live links.
- Only the owner can create an invitation. Joining with an invalid, expired or
  already-used token returns one generic error and reveals no Group details.
- Redeeming when already a member is idempotent and does not consume the token.
- The join is rejected when the Group is full.

These are security requirements, not presentation choices.

## 4. Schema and migration

Authorized tables, and only these:

| Table | Purpose |
| --- | --- |
| `groups` | Private Group, owner and timestamps |
| `group_members` | Current membership; no role column |
| `group_invites` | Hashed single-use invite, expiry and use marker |

One existing table changes: `messages.scope_type` gains `group`. Both providers
rebuild `messages` and copy every existing Room, DM, Server-channel and Group
row. This is the second rebuild after M5d; it is additive with respect to
behavior, and Room/DM/Server rows are preserved exactly.

Bun uses `PRAGMA user_version = 2`. A `VACUUM INTO` backup is written before the
M5c migration. `migrateToM5c` and `migrateDownFromM5c` support up/down testing;
the down migration deletes only Group messages and Group tables, restores the
M5d message constraint and leaves Server data intact.

Cloudflare uses `migrations/0005_groups.sql` and
`rollbacks/0005_groups.down.sql`. The rollback is manual, like M5d, and must be
run only after writes stop and D1 is backed up.

The earlier M5d down migration is only valid after M5c has been rolled back;
tests exercise the ordered M5c-down → M5d-down path.

## 5. Contract

| Method | Route | Authorization |
| --- | --- | --- |
| `POST` | `/api/groups` | signed in; creator becomes owner |
| `POST` | `/api/groups/invite` | signed in; valid unused, unexpired token; capacity checked |
| `POST` | `/api/groups/:id/invites` | owner only; returns the raw token once |
| `POST` | `/api/groups/:id/leave` | member, not owner |
| `DELETE` | `/api/groups/:id` | owner only |
| `GET` | `/api/messages?scopeType=group&scopeId=…` | current member |
| socket | `message.send` with `scopeType: 'group'` | current member |

Bootstrap includes `groups` with members, presence, owner id and last message
time. Realtime events added: `group.members` and `group.deleted`. The feature
flag is `features.groups`; protocol version is unchanged because existing
events and routes keep their shape.

## 6. Reuse of the media plane

Group Voice does not duplicate WebRTC, streaming or remote control.

- Voice joins use the existing `voice.join` event with the Group id as the
  existing `roomId` wire field. Authorization now resolves Room, Server Voice
  channel and Group membership; the database decides which rule applies.
- Group streaming uses the existing stream store/session, keyed by Group id.
  A Group member must currently be in that Group's voice session to start
  sharing. The first sharer becomes the stream host; a second sharer is refused
  while that stream is live. The existing viewer cap applies.
- Group control uses the existing control session/grant/data-channel path. The
  stream host enables control and explicitly approves a waiting Group member.
  Revocation, release, queue bounds, grant expiry, single controller,
  disconnect teardown and emergency stop remain unchanged.
- Group voice, stream and control state is in-memory only and is destroyed when
  the session ends or the Group is deleted. It is never written to Group
  history.
- Server Voice channels remain voice/camera only: they have no screenshare or
  remote control. Room streaming and control behavior is preserved.

## 7. UI

Groups live inside Messages, beside Direct Messages. There is no Groups rail
destination and no Server treatment.

- DM and Group lists in the Messages sidebar.
- Create Group and Join with invitation.
- Group conversation with persisted history and mention styling.
- Group header with member count, Group Voice join/leave, screen-share stage,
  watching state and remote-control request/active/revoked states.
- Group info panel with owner-only invite creation, member list, owner label,
  no roles, leave for members and delete for the owner.
- No channels, no role editor, no Group Server conversion. M5c had no camera
  tiles; **M7 now adds opt-in camera tiles**, so that original sentence is
  historical only.

## 8. Verification boundary

Verification must distinguish the web render from Tauri/native behavior and
must state whether media was exercised on one machine or across machines.
Loopback WebRTC and synthetic input are useful verification, but they are not a
claim of multi-machine or physical Windows input validation.
