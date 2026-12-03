/* ============================================================
   CONCEPT A — STAGE 6 CONNECTED PROTOTYPE
   Rooms · Groups · Server overview · Text · Camera · Remote
   Stream pop-out · Search · Command palette · Dialogs
   Loaded before the inline app script. Every function is called
   from render(), after ico/msgRow/etc. exist.
   ============================================================ */
(function () {
  const icon = (n, cls) => ico(n, cls || 'ico');

  /* ------------------------------------------------------------
     ROOMS
     ------------------------------------------------------------ */
  const roomsCtx = () => `
  <div class="ctx__head">
    <div class="ctx__icon">${icon('pad')}</div>
    <div><div class="ctx__title">Rooms</div><div class="ctx__sub">4 open &middot; voice-first</div></div>
    <button class="ctx__add" aria-label="Create room" data-hash="#a/dialog/create">${icon('plus')}</button>
  </div>
  <div class="ctx__scroll">
    <div class="cat"><span class="label">Browse</span></div>
    <div class="ch" data-active="true">${icon('pad')}All rooms<span class="ch__badge">4</span></div>
    <div class="ch">${icon('head')}Voice rooms<span class="ch__badge">3</span></div>
    <div class="ch">${icon('video')}Game rooms<span class="ch__badge">1</span></div>
    <div class="cat"><span class="label">Yours</span></div>
    <div class="ch">${icon('users')}Friends in<span class="ch__badge">2</span></div>
    <div class="ch">${icon('bell')}Invites<span class="ch__badge">1</span></div>
    <div class="ch">${icon('lock')}Locked room</div>
  </div>
  <div class="ctx__dock">
    <div class="ctx__dockTop"><span class="dot"></span>4 rooms open</div>
    <div class="ctx__dockSub">Joining is always explicit</div>
  </div>`;

  const roomCard = (mark, name, meta, mode, faces, acts) => `
    <article class="rvc">
      <div class="rvc__top">
        <div class="srow__sq">${mark}</div>
        <div><div class="rvc__name">${name}</div><div class="rvc__meta">${meta}</div></div>
        <span class="chip${mode.on ? ' chip--accent' : ''}">${mode.label}</span>
      </div>
      <div class="rvc__faces">${faces.map(f => `<span class="avatar av-img">${f}</span>`).join('')}<span>${acts.faces}</span></div>
      <div class="rvc__acts">${acts.buttons}</div>
    </article>`;

  const roomsMain = () => `
  <div class="mainbar">
    <span class="mainbar__title">Rooms</span>
    <span class="mainbar__topic">No auto-join &middot; capacity is measured</span>
    <div class="mainbar__right">
      <label class="field" style="width:190px">${icon('search')}<input class="field__in" id="roomSearch" placeholder="Search rooms" aria-label="Search rooms"></label>
      <button class="btn btn--sm btn--accent" data-hash="#a/dialog/create">${icon('plus')}Create room</button>
    </div>
  </div>
  <div class="rv">
    <div class="rvfilter">
      <button class="rvchip" data-on="true">All · 4</button>
      <button class="rvchip">Voice · 3</button>
      <button class="rvchip">Games · 1</button>
      <button class="rvchip">Friends in · 2</button>
      <button class="rvchip">Invites · 1</button>
    </div>
    <div class="rv__grid">
      ${roomCard('F', 'Friday Night Racing', 'Ansh &middot; 3 of 4 &middot; voice', { label: 'Voice', on: true }, ['A', 'R', 'K'], { faces: '2 in voice', buttons: `
        <button class="btn btn--sm btn--accent">${icon('phone')}Join voice</button>
        <button class="btn btn--sm">Copy invite</button>` })}
      ${roomCard('S', 'Study &amp; Focus', 'Meera &middot; 2 of 4 &middot; voice', { label: 'Voice', on: true }, ['M', 'I'], { faces: '1 in voice', buttons: `
        <button class="btn btn--sm btn--accent">${icon('phone')}Join voice</button>` })}
      ${roomCard('C', 'Clips Review', 'Kabir &middot; streaming &middot; 2 viewers', { label: 'Stream', on: true }, ['K', 'D'], { faces: '2 watching', buttons: `
        <button class="btn btn--sm" data-state="disabled">${icon('lock')}Stream full &middot; 2 of 2</button>` })}
      <div class="rv__empty" id="roomEmpty" hidden>
        ${icon('search')}
        <span><b>No rooms match your search.</b> Try a name, a game or a friend.</span>
        <button class="btn btn--sm" style="margin-left:auto" data-clear-search>Clear search</button>
      </div>
    </div>
  </div>`;

  /* ------------------------------------------------------------
     GROUPS
     ------------------------------------------------------------ */
  const groupsCtx = () => `
  <div class="ctx__head">
    <div class="ctx__icon">${icon('msg')}</div>
    <div><div class="ctx__title">Messages</div><div class="ctx__sub">3 unread &middot; 2 groups</div></div>
    <button class="ctx__add" aria-label="New group">${icon('plus')}</button>
  </div>
  <div class="ctx__scroll">
    <div class="cat"><span class="label">Direct messages</span></div>
    ${dmRow('R', 'Riya', 'Are we still on tonight?', { badge: '2' })}
    ${dmRow('K', 'Kabir', 'Sent a voice memo')}
    ${dmRow('M', 'Meera', 'Lobby is up whenever')}
    <div class="cat"><span class="label">Groups &middot; optional</span></div>
    ${dmRow('N', 'Night Owls', '5 members &middot; 2 unread', { active: true, badge: '2' })}
    ${dmRow('S', 'Study Group', 'Notes due at 22:00')}
    ${dmRow('C', 'Clip Co.', 'Invite only &middot; 4 members')}
    <div class="cat"><span class="label">Create</span></div>
    <div class="ch">${icon('plus')}New group &middot; invite only</div>
  </div>
  <div class="ctx__dock">
    <div class="ctx__dockTop"><span class="dot"></span>2 groups open</div>
    <div class="ctx__dockSub">Groups never auto-join you</div>
  </div>`;

  const groupsMain = () => `
  <div class="mainbar">
    <div class="dmhead">
      <div class="avatar av-30 av-img" style="background:var(--raised-2)">N</div>
      <div class="dmhead__id">
        <div class="dmhead__name">Night Owls</div>
        <div class="dmhead__sub">5 members &middot; 2 online &middot; invite-only group</div>
      </div>
    </div>
    <div class="mainbar__right">
      <button class="iconbtn" aria-label="Voice call">${icon('phone')}</button>
      <button class="iconbtn" aria-label="Group info">${icon('users')}</button>
      <button class="iconbtn" aria-label="More">${icon('more')}</button>
    </div>
  </div>
  <div class="grp">
    <div class="grp__pins">
      <div class="grp__pin">
        <div class="grp__pinT">${icon('pin')}Invite link</div>
        <div class="grp__code"><b>meldrift.gg/owls-4K2</b><button class="btn btn--sm">Copy</button></div>
        <div class="grp__pinS">Anyone with the link can request to join. You approve every member.</div>
      </div>
      <div class="grp__pin">
        <div class="grp__pinT">${icon('bell')}Notifications</div>
        <div class="grp__code">
          <div class="toggle" data-on="true"></div>
          <b>All messages</b>
          <span style="margin-left:auto;font-size:10px;color:var(--t3)">DND overrides</span>
        </div>
        <div class="grp__pinS">Mentions only during quiet hours. Local setting.</div>
      </div>
    </div>
    <div class="msgs">
      <div class="daysep"><span>Today</span></div>
      ${msgRow('Riya', 'R', '21:04', 'Lobby is open for tonight &mdash; join when you can.', { start: true })}
      ${msgRow('Ansh', 'A', '21:06', 'I&rsquo;ll be on voice a bit before nine.', { start: true })}
      ${msgRow('Meera', 'M', '21:09', 'Taking the last slot. Voice only for me tonight.', { start: true })}
      <div class="grp__sys">${icon('users')}<span><b>Ishaan</b> was added to the group by Riya</span></div>
      ${msgRow('Riya', 'R', '21:12', 'Five of us now. Invite link is pinned, no need to resend.', { start: true })}
    </div>
    <div class="composer-wrap" style="padding-top:0">
      <div class="composer">
        ${icon('clip')}<span class="composer__ph">Message Night Owls</span>${icon('smile')}<span class="composer__send">${icon('send')}</span>
      </div>
    </div>
  </div>`;

  const groupsSide = () => `
  <div class="members__head"><span class="members__title">Group info</span><span class="members__count">5</span></div>
  <div class="members__scroll">
    <div class="mgroup label">Members</div>
    <div class="mrow"><div class="avatar av-30 av-img">A</div><div><div class="mrow__name">Ansh</div><div class="mrow__act">Owner &middot; online</div></div><span class="rolechip">Owner</span></div>
    <div class="mrow"><div class="avatar av-30 av-img">R</div><div><div class="mrow__name">Riya</div><div class="mrow__act">Online &middot; in voice</div></div><span class="rolechip">Admin</span></div>
    <div class="mrow"><div class="avatar av-30 av-img">M</div><div><div class="mrow__name">Meera</div><div class="mrow__act">Online</div></div></div>
    <div class="mrow"><div class="avatar av-30 av-img">I</div><div><div class="mrow__name">Ishaan</div><div class="mrow__act">Invited &middot; awaiting approval</div></div><span class="rolechip">Pending</span></div>
    <div class="mrow mrow--off"><div class="avatar av-30 av-img">K</div><div><div class="mrow__name">Kabir</div><div class="mrow__act">Offline &middot; 2d</div></div></div>
    <div class="mgroup label">Group settings</div>
    <div class="ch" style="margin:2px 6px">${icon('bell')}Notifications</div>
    <div class="ch" style="margin:2px 6px">${icon('users')}Invite &amp; approvals</div>
    <div class="ch" style="margin:2px 6px">${icon('msg')}Rename group</div>
    <div class="grp__pinS" style="padding:8px 12px">Groups are optional and invitation-only. Leaving does not delete the group.</div>
  </div>
  <div class="ctx__dock" style="margin:8px">
    <div class="ctx__dockTop" style="color:var(--status-danger)">${icon('alert')}Owner only: delete group</div>
    <div class="ctx__dockSub">Members keep their messages locally</div>
  </div>`;

  /* ------------------------------------------------------------
     SERVER OVERVIEW
     ------------------------------------------------------------ */
  const overviewMain = () => `
  <div class="ovw">
    <div class="ovw__hero">
      <div class="ovw__mark">G</div>
      <div>
        <div class="ovw__t">Gaming</div>
        <div class="ovw__s">8 members &middot; 4 online &middot; 2 in voice &middot; created May 2024</div>
      </div>
      <div class="ovw__acts">
        <button class="btn btn--sm btn--accent">${icon('plus')}Invite</button>
        <button class="btn btn--sm">${icon('gear')}Server settings</button>
      </div>
    </div>
    <div class="ovw__cols">
      <section class="card">
        <div class="card__head"><span class="card__title">Start here</span><span class="card__link">Channels ${icon('arrow-r')}</span></div>
        <div class="card__body">
          <div class="ovc__row" data-hash="#a/text">${icon('hash')}<b>general</b><span style="color:var(--t3);margin-left:6px">chat</span><span class="ch__badge" style="margin-left:auto">3</span></div>
          <div class="ovc__row" data-hash="#a/text">${icon('hash')}<b>clips-and-screenshots</b></div>
          <div class="ovc__row" data-hash="#a/voice">${icon('head')}<b>Lounge</b><span style="color:var(--t3);margin-left:6px">2 in voice</span></div>
          <div class="ovc__row" data-hash="#a/voice">${icon('head')}<b>Gaming desk</b></div>
          <div class="ovc__note">Voice is the centre of a server. Text never pulls you into it.</div>
        </div>
      </section>
      <section class="card">
        <div class="card__head"><span class="card__title">Events</span><span class="card__link">Server events</span></div>
        <div class="card__body" style="padding-top:4px">
          <div class="ovc__event" style="margin:0 8px">
            <div class="ovc__date"><b>FRI</b><span>21:00</span></div>
            <div><div class="ovc__eventT">Friday Night Racing</div><div class="ovc__eventS">Lounge &middot; voice + stream</div></div>
            <div class="ovc__going"><span class="avatar av-img">A</span><span class="avatar av-img">R</span><span class="avatar av-img">K</span><span>6 going</span></div>
          </div>
          <div class="ovc__row" style="margin:6px 8px 0">${icon('bell')}<b>Interested</b><span style="color:var(--t3);margin-left:6px">Added to your events</span></div>
          <div class="ovc__note">Events show the host&rsquo;s local time and start only when the host starts them.</div>
        </div>
      </section>
      <section class="card">
        <div class="card__head"><span class="card__title">Pinned</span><span class="card__link">3 pinned</span></div>
        <div class="card__body">
          <div class="ovc__pin"><span style="font-size:16px;color:var(--t3)">${icon('pin')}</span><div><div class="arow__txt"><b>Voice rules</b> &mdash; muted by default, camera off</div><div class="arow__meta">#general &middot; pinned by Ansh</div></div></div>
          <div class="ovc__pin"><span style="font-size:16px;color:var(--t3)">${icon('pin')}</span><div><div class="arow__txt"><b>Stream cap</b> &mdash; 2 viewers per room</div><div class="arow__meta">#clips-and-screenshots</div></div></div>
          <div class="ovc__pin"><span style="font-size:16px;color:var(--t3)">${icon('pin')}</span><div><div class="arow__txt"><b>Remote control</b> &mdash; approval per session</div><div class="arow__meta">Pinned by Kabir</div></div></div>
        </div>
      </section>
    </div>
  </div>`;

  /* ------------------------------------------------------------
     TEXT CHANNEL
     ------------------------------------------------------------ */
  const textMain = () => `
  <div class="mainbar">
    <span class="mainbar__hash">#</span>
    <span class="mainbar__title">general</span>
    <span class="mainbar__topic">Game nights, clips and general chat.</span>
    <div class="mainbar__right">
      <span class="livechip"><span class="dot"></span>Live stream</span>
      <button class="iconbtn" aria-label="Search channel">${icon('search')}</button>
      <button class="iconbtn" aria-label="Pinned messages">${icon('pin')}</button>
      <button class="iconbtn" data-on="true" aria-label="Members">${icon('users')}</button>
    </div>
  </div>
  <div class="msgs">
    <div class="daysep"><span>Today</span></div>
    ${msgRow('Ansh', 'A', '21:04', 'Anyone up for a round at nine?', { start: true })}
    ${msgRow('Riya', 'R', '21:06', 'Count me in &mdash; I&rsquo;ll be on voice a bit before.', { start: true })}
    ${msgRow('Kabir', 'K', '21:09', 'Clip from last night, still uploading.', { start: true, attach: true })}
    <div class="unreaddiv"><span>New messages</span></div>
    ${msgRow('Meera', 'M', '21:12', 'Nine works. I&rsquo;ll grab the lobby, <em>@Ansh</em> bring the new map.', { start: true })}
    <div class="msg msg--group-start" style="padding-bottom:2px">
      <div class="msg__gutter"><span class="msg__time">21:13</span></div>
      <div class="msg__body">
        <div class="thread">
          <div class="thread__head">${icon('msg')}Thread${' '}${icon('arrow-r')}<span>4 replies &middot; last 2m ago</span></div>
          <div class="thread__row"><span class="avatar av-img">R</span><div><b>Riya</b> &mdash; lobby code is in the pinned message.</div></div>
          <div class="thread__row"><span class="avatar av-img">D</span><div><b>Dev</b> &mdash; joining in five.</div><button class="btn btn--sm">View thread</button></div>
        </div>
      </div>
    </div>
    ${msgRow('Dev', 'D', '21:14', 'I can fill the fourth slot if you need one.', { start: true })}
    ${msgRow('Ansh', 'A', '21:17', 'Perfect, we&rsquo;ll run the new map first.', { start: true })}
  </div>
  <div class="composer-wrap">
    <div class="composer">${icon('clip')}<span class="composer__ph">Message #general</span>${icon('smile')}<span class="composer__send">${icon('send')}</span></div>
  </div>`;

  /* ------------------------------------------------------------
     VOICE + CAMERA
     ------------------------------------------------------------ */
  const cameraSide = () => `
  <div class="members__head"><span class="members__title">Voice &amp; camera</span><span class="members__count">3</span></div>
  <div class="members__scroll">
    <div class="mgroup label">In this call</div>
    <div class="mrow"><div class="avatar av-30 av-img">A</div><div><div class="mrow__name">Ansh</div><div class="mrow__act">Voice &middot; camera off</div></div><span class="mrow__mic">${icon('mic')}</span></div>
    <div class="mrow"><div class="avatar av-30 av-img">R</div><div><div class="mrow__name">Riya</div><div class="mrow__act">Voice &middot; camera on</div></div><span class="mrow__mic">${icon('video')}</span></div>
    <div class="mrow"><div class="avatar av-30 av-img">M</div><div><div class="mrow__name">Meera</div><div class="mrow__act">Voice &middot; muted</div></div><span class="mrow__mic">${icon('micoff')}</span></div>
    <div class="mgroup label">Call settings</div>
    <div class="ch" style="margin:2px 6px">${icon('video')}Camera starts off</div>
    <div class="ch" style="margin:2px 6px">${icon('users')}Camera calls &middot; up to 3</div>
    <div class="ch" style="margin:2px 6px">${icon('screen')}Screen share audio rule</div>
    <div class="grp__pinS" style="padding:8px 12px">Voice chat is excluded from shared system audio, so nobody hears their own voice echoed back.</div>
    <div class="grp__pinS" style="padding:0 12px 8px">Audio-only capacity is measured and configurable, not a fixed number in the UI.</div>
  </div>
  <div class="ctx__dock" style="margin:8px">
    <div class="ctx__dockTop"><span class="dot"></span>Voice connected &middot; Lounge</div>
    <div class="ctx__dockSub">Simulated media &middot; 28 ms</div>
  </div>`;

  const camTile = (initial, name, mic, opts = {}) => `
    <div class="cam ${opts.off ? 'cam--off' : ''}" ${opts.speaking ? 'aria-current="true"' : ''}>
      ${opts.off ? '' : '<div class="cam__feed" style="background-image:url(\'assets/cam.jpg\')"></div>'}
      <div class="cam__off">${icon('video')}Camera off</div>
      ${opts.live ? '<span class="cam__live"><span class="dot"></span>LIVE</span>' : ''}
      <span class="cam__tag ${mic === 'muted' ? 'cam__tag--muted' : ''}">${icon(mic === 'muted' ? 'micoff' : 'mic')}${name}</span>
      ${opts.speaking ? '<span class="cam__ring"></span>' : ''}
    </div>`;

  const cameraMain = () => `
  <div class="mainbar">
    <span class="mainbar__hash">${icon('head')}</span>
    <span class="mainbar__title">Lounge</span>
    <span class="mainbar__topic">Voice + camera &middot; simulated media</span>
    <div class="mainbar__right">
      <button class="iconbtn" data-on="true" aria-label="Camera on">${icon('video')}</button>
      <button class="iconbtn" aria-label="Screen share">${icon('screen')}</button>
      <button class="iconbtn" aria-label="More">${icon('more')}</button>
    </div>
  </div>
  <div class="cams">
    <div class="cams__head">
      <span class="label">Camera call &middot; 3 of 3</span>
      <span class="cams__note">Simulated feeds &middot; no capture</span>
    </div>
    <div class="cams__grid">
      ${camTile('R', 'Riya', 'on', { speaking: true })}
      ${camTile('A', 'Ansh', 'muted')}
      ${camTile('M', 'Meera', 'muted', { off: true })}
      ${camTile('K', 'Kabir', 'on')}
    </div>
    <div class="cams__ctrl">
      <div class="toggle" data-on="true"></div><span class="cams__hint">Microphone muted by default &middot; camera off until you enable it &middot; simulated feeds</span>
      <button class="btn btn--sm" data-state="disabled">${icon('lock')}Camera full &middot; 3 of 3</button>
    </div>
  </div>`;

  /* ------------------------------------------------------------
     REMOTE CONTROL
     ------------------------------------------------------------ */
  const remoteCtx = () => `
  <div class="ctx__head">
    <div class="ctx__icon">${icon('screen')}</div>
    <div><div class="ctx__title">Remote control</div><div class="ctx__sub">Off by default &middot; approval only</div></div>
  </div>
  <div class="ctx__scroll">
    <div class="cat"><span class="label">Target</span></div>
    <div class="rc__target">
      ${icon('video')}
      <div><b title="Cyberpunk 2077">Cyberpunk 2077</b><span title="Borderless &middot; not minimised">Borderless &middot; not minimised</span></div>
      <div class="toggle"></div>
    </div>
    <div class="cat"><span class="label">Queue</span></div>
    <div class="rc__req">${icon('users')}<b>Dev</b> requests control<span class="mono">18s</span></div>
    <div class="grp__pinS" style="padding:6px 8px">One controller at a time. Approving a second player ends the first grant.</div>
    <div class="cat"><span class="label">Safety</span></div>
    <div class="rcb"><span title="Emergency stop">Emergency stop</span><span class="keycaps"><span class="keycap">Ctrl</span><span class="keycap">Alt</span><span class="keycap">F12</span></span></div>
    <div class="rcb">${icon('alert')}<span>Window lock revokes</span></div>
    <div class="rcb">${icon('refresh')}<span>Reconnect re-approves</span></div>
  </div>
  <div class="ctx__dock">
    <div class="ctx__dockTop"><span class="dot" style="background:var(--t3)"></span>Control disabled</div>
    <div class="ctx__dockSub">Simulated &middot; no input is sent</div>
  </div>`;

  const remoteMain = () => `
  <div class="mainbar">
    <span class="mainbar__title">Remote control</span>
    <span class="mainbar__topic">Cyberpunk 2077 &middot; approval per session</span>
    <div class="mainbar__right">
      <span class="livechip"><span class="dot"></span>Live stream</span>
      <button class="iconbtn" aria-label="More">${icon('more')}</button>
    </div>
  </div>
  <div class="rc">
    <div class="rc__grid">
      <section class="rc__card">
        <div class="rc__eyebrow">${icon('users')}Request<span>Simulated</span></div>
        <div class="rc__row">
          <div class="rc__who">
            <div class="avatar av-img">D</div>
            <div><div class="rc__name">Dev</div><div class="rc__sub">Viewer &middot; watching 6m</div></div>
          </div>
          <div class="rc__acts">
            <button class="btn btn--sm btn--accent">Approve</button>
            <button class="btn btn--sm">Skip</button>
          </div>
        </div>
        <div class="rc__expiry">${icon('alert')}Request expires in 18s<i><b></b></i></div>
        <div class="rc__note">Approval arms only your selected window. Nothing is sent until you approve.</div>
      </section>
      <section class="rc__card rc__card--active">
        <div class="rc__eyebrow">${icon('screen')}Active &middot; simulated<span>00:42</span></div>
        <div class="rc__bar"><span class="dot"></span>Dev is controlling your screen<span class="mono">3 ms</span></div>
        <div class="rc__keys">
          <span class="keycap">W</span><span class="keycap">A</span><span class="keycap">S</span><span class="keycap">D</span>
          <span class="keycap">Ctrl</span><span class="keycap">Shift</span>
          <button class="btn btn--sm btn--danger">${icon('stop')}Stop control</button>
        </div>
        <div class="rc__note"><b>Held keys are released</b> on stop, revoke, disconnect, window lock or emergency stop. Reconnecting never restores control silently.</div>
      </section>
      <section class="rc__card rc__revoked">
        <div class="rc__eyebrow">${icon('x')}Revoked<span>Simulated</span></div>
        <div class="rc__reason">${icon('alert')}&ldquo;Control stopped by host&rdquo; &middot; all keys released</div>
        <div class="rc__reason">${icon('lock')}&ldquo;Window locked&rdquo; &mdash; control ends immediately</div>
        <div class="rc__reason">${icon('refresh')}&ldquo;You disconnected&rdquo; &mdash; approval required again</div>
      </section>
      <section class="rc__card">
        <div class="rc__eyebrow">${icon('lock')}What control reaches<span>Boundaries</span></div>
        <div class="rc__note">Only the host&rsquo;s focused window receives input. Elevated games need the same integrity level. Anti-cheat may ignore synthetic input &mdash; Meldrift does not bypass it.</div>
        <div class="rc__keys">
          <span class="keycap">Ctrl</span><span class="keycap">Alt</span><span class="keycap">F12</span>
          <span style="font-size:10px;color:var(--t3);margin-left:4px">Emergency stop &mdash; always available on the host</span>
        </div>
      </section>
    </div>
  </div>`;

  const remoteSide = () => `
  <div class="members__head"><span class="members__title">Control</span><span class="members__count">1</span></div>
  <div class="members__scroll">
    <div class="mgroup label">Controller</div>
    <div class="mrow"><div class="avatar av-30 av-img">D</div><div><div class="mrow__name">Dev</div><div class="mrow__act">Approved &middot; live input</div></div><span class="rolechip">Input</span></div>
    <div class="mgroup label">Permissions</div>
    <div class="rcb">${icon('mic')}<span>Keyboard &amp; mouse</span><span class="rcb__note">forwarded</span></div>
    <div class="rcb">${icon('lock')}<span>Gamepad</span><span class="rcb__note">not supported</span></div>
    <div class="rcb">${icon('users')}<span>One controller</span><span class="rcb__note">at a time</span></div>
    <div class="mgroup label">Viewers</div>
    <div class="mrow"><div class="avatar av-30 av-img">R</div><div><div class="mrow__name">Riya</div><div class="mrow__act">Watching &middot; 8m</div></div></div>
    <div class="mrow"><div class="avatar av-30 av-img">M</div><div><div class="mrow__name">Meera</div><div class="mrow__act">Watching &middot; 6m</div></div></div>
    <div class="grp__pinS" style="padding:8px 12px">You can revoke instantly from this panel or with <span class="keycap">Ctrl</span> <span class="keycap">Alt</span> <span class="keycap">F12</span>. Clicks and keystrokes go to the host&rsquo;s PC while active.</div>
  </div>
  <div class="ctx__dock" style="margin:8px">
    <div class="ctx__dockTop" style="color:var(--status-warning)">${icon('alert')}Simulated session</div>
    <div class="ctx__dockSub">Not connected to a backend</div>
  </div>`;

  /* ------------------------------------------------------------
     STREAM POP-OUT
     ------------------------------------------------------------ */
  const popoutMain = () => `
  <div class="pop">
    <div class="pop__bar">
      <span class="livepill" style="display:flex;align-items:center;gap:5px;height:22px;padding:0 8px;border-radius:5px;background:var(--status-live-wash);color:var(--status-live);font-size:9px;letter-spacing:.1em;font-weight:650"><span class="dot" style="width:4px;height:4px;border-radius:50%;background:var(--status-live)"></span>LIVE</span>
      <span class="pop__t">Kabir</span><span class="pop__s">Clips &amp; Streams &middot; 1080p60</span>
      <div class="pop__acts">
        <button class="iconbtn" aria-label="Picture-in-picture">${icon('screen')}</button>
        <button class="iconbtn" aria-label="Restore window">${icon('refresh')}</button>
        <button class="iconbtn" aria-label="Close pop-out" data-hash="#a/streaming">${icon('x')}</button>
      </div>
    </div>
    <div class="pop__stage">
      <div class="pop__bg"></div><div class="pop__veil"></div>
      <span class="pop__note">Simulated stage &middot; no capture</span>
      <div class="pop__stats">
        <div class="pop__stat">BITRATE<b>6.2 Mbps</b></div>
        <div class="pop__stat">FPS<b>60</b></div>
        <div class="pop__stat">DROPPED<b>0.1%</b></div>
      </div>
      <div class="pop__foot">
        <div class="avatars"><span class="avatar av-img">A</span><span class="avatar av-img">R</span><span class="avatar av-img">M</span></div>
        <span>12 watching &middot; 4 in voice</span>
        <div class="pop__actsStatic">
          <button class="btn btn--sm">${icon('msg')}Open chat</button>
          <button class="btn btn--sm btn--danger">${icon('stop')}Stop stream</button>
        </div>
      </div>
    </div>
  </div>`;

  /* ------------------------------------------------------------
     SEARCH + COMMAND PALETTE OVERLAYS
     ------------------------------------------------------------ */
  const searchOverlay = () => `
  <div class="ovl ovl--right">
    <div class="searchovl" role="dialog" aria-label="Search" tabindex="-1">
      <div class="searchovl__top">
        ${icon('search')}
        <span class="searchovl__q">clips<i></i></span>
        <span class="keycap">Esc</span>
      </div>
      <div class="searchovl__scopes">
        <button class="rvchip" data-on="true">All</button>
        <button class="rvchip">Messages</button>
        <button class="rvchip">People</button>
        <button class="rvchip">Rooms</button>
      </div>
      <div class="searchovl__body">
        <div class="pal__sec">Messages &middot; 3</div>
        <div class="res" data-sel="true" data-hash="#a/text">
          <div class="res__ico">#</div>
          <div style="min-width:0"><div class="res__t"><b>clips</b>-and-screenshots &middot; Kabir</div><div class="res__s">Here&rsquo;s the clip from last night &mdash; still sending</div></div>
          <span class="res__meta">Gaming &middot; 14m</span>
        </div>
        <div class="res" data-hash="#a/messages">
          <div class="res__ico">@</div>
          <div><div class="res__t">Riya &middot; &ldquo;send the <b>clips</b> tonight&rdquo;</div><div class="res__s">Direct message &middot; yesterday</div></div>
          <span class="res__meta">2m</span>
        </div>
        <div class="res" data-hash="#a/text">
          <div class="res__ico">#</div>
          <div><div class="res__t">clips-and-screenshots &middot; pinned</div><div class="res__s">Stream cap &mdash; 2 viewers per room</div></div>
          <span class="res__meta">Pinned</span>
        </div>
        <div class="pal__sec">People &middot; 1</div>
        <div class="res" data-hash="#a/streaming">
          <div class="res__ico">${icon('users')}</div>
          <div><div class="res__t">Kabir &middot; <span style="color:var(--t3)">@kabir</span></div><div class="res__s">Streaming now &middot; 1080p60</div></div>
          <button class="res__go btn btn--sm">Open</button>
        </div>
        <div class="pal__sec">No results in Rooms</div>
        <div class="res" style="opacity:.7"><div class="res__ico">${icon('lock')}</div><div><div class="res__t">Search is local</div><div class="res__s">Rooms you cannot open are not indexed</div></div></div>
      </div>
      <div class="searchovl__foot">
        <span class="keycap">&#8593;</span><span class="keycap">&#8595;</span><span>to move</span>
        <span class="keycap">Enter</span><span>to open</span>
        <span class="keycap">Esc</span><span>to close</span>
        <span>7 results &middot; local</span>
      </div>
    </div>
  </div>`;

  const paletteOverlay = () => `
  <div class="ovl ovl--center">
    <div class="pal" role="dialog" aria-label="Command palette" tabindex="-1">
      <div class="pal__field">
        ${icon('search')}
        <span class="pal__q"><span>voi</span><i style="display:inline-block;width:1px;height:14px;background:var(--accent);vertical-align:-2px"></i></span>
        <span class="keycap">Ctrl</span><span class="keycap">K</span>
      </div>
      <div class="pal__body">
        <div class="pal__sec">Go to</div>
        <div class="pal__item" data-sel="true" data-hash="#a/camera">${icon('head')}Voice &middot; Lounge<span class="keycap">&#8629;</span></div>
        <div class="pal__item" data-hash="#a/settings">${icon('mic')}Voice &amp; video settings<span class="pal__hint">Settings</span></div>
        <div class="pal__item" data-hash="#a/camera">${icon('phone')}Start a call<span class="pal__hint">Simulated</span></div>
        <div class="pal__sec">Servers &amp; rooms</div>
        <div class="pal__item" data-hash="#a/overview">${icon('server')}Gaming &middot; server overview<span class="pal__hint">Overview</span></div>
        <div class="pal__item" data-hash="#a/rooms">${icon('pad')}Rooms &middot; browse<span class="pal__hint">4 open</span></div>
        <div class="pal__sec">Actions</div>
        <div class="pal__item" data-hash="#a/palette" data-state="disabled" style="opacity:.55">${icon('video')}Start streaming<span class="pal__hint">Needs a capture source</span></div>
        <div class="pal__item" data-hash="#a/palette" data-state="disabled" style="opacity:.55">${icon('screen')}Enable remote control<span class="pal__hint">Off by default</span></div>
      </div>
      <div class="pal__foot">
        <span class="keycap">&#8593;</span><span class="keycap">&#8595;</span><span>navigate</span>
        <span class="keycap">Enter</span><span>open</span>
        <span class="keycap">Esc</span><span>close</span>
        <span>Simulated command results &middot; nothing is started</span>
      </div>
    </div>
  </div>`;

  /* ------------------------------------------------------------
     DIALOGS
     ------------------------------------------------------------ */
  const dialogCreate = () => `
  <div class="ovl ovl--dialog">
    <div class="dlg" role="dialog" aria-label="Create room" tabindex="-1">
      <div class="dlg__head">${icon('pad')}<div><div class="dlg__t">Create room</div><div class="dlg__d">Rooms are invitation-based. Nobody joins until you share the code, and no voice is joined automatically.</div></div></div>
      <div class="dlg__body">
        <div class="dlg__label">Room name</div>
        <div class="dlg__field">${icon('pad')}<span>Friday Night Racing</span><span class="dlg__caret"></span></div>
        <div class="dlg__label">Mode</div>
        <div class="dlg__radios">
          <div class="dlg__radio" data-on="true" data-radio><span class="radio__dot"></span><div><b>Voice + text</b></div><span>Recommended</span></div>
          <div class="dlg__radio" data-radio><span class="radio__dot"></span><div><b>Voice only</b></div><span>No text channel</span></div>
        </div>
        <div class="dlg__label">Capacity</div>
        <div class="dlg__field">${icon('users')}<span style="color:var(--t2)">4 people &middot; measured voice capacity</span>${icon('chev-d')}</div>
        <div class="dlg__help">Streaming inside the room supports 2 viewers. Adding people never turns voice on for them.</div>
      </div>
      <div class="dlg__foot">
        <span class="dlg__hint">Simulated &middot; no room is persisted</span>
        <button class="btn btn--sm" data-hash="#a/rooms">Cancel</button>
        <button class="btn btn--sm btn--accent" data-toast="Room created (simulated)" data-back="#a/rooms">Create room</button>
      </div>
    </div>
  </div>`;

  const dialogLeave = () => `
  <div class="ovl ovl--dialog">
    <div class="dlg dlg--sm" role="dialog" aria-label="Leave server" tabindex="-1">
      <div class="dlg__head" style="color:var(--status-danger)">${icon('alert')}<div><div class="dlg__t" style="color:var(--t1)">Leave Gaming?</div><div class="dlg__d">You will stop receiving messages and voice invites from this server, and it disappears from your rail. Your messages stay where they are.</div></div></div>
      <div class="dlg__foot" style="margin-top:14px">
        <button class="btn btn--sm" data-hash="#a/overview">Cancel</button>
        <button class="btn btn--sm btn--danger" data-toast="Left Gaming (simulated)" data-back="#a/home">Leave server</button>
      </div>
    </div>
  </div>`;

  const dialogAddFriend = () => `
  <div class="ovl ovl--dialog">
    <div class="dlg dlg--sm" role="dialog" aria-label="Add friend" tabindex="-1">
      <div class="dlg__head">${icon('users')}<div><div class="dlg__t">Add friend</div><div class="dlg__d">You can add someone by username. They must accept before you can message them.</div></div></div>
      <div class="dlg__body">
        <div class="dlg__label">Username</div>
        <div class="dlg__field" style="border-color:#4a302a;box-shadow:0 0 0 3px #1d1412">${icon('users')}<span>riya#4</span><span class="dlg__caret"></span></div>
        <div class="dlg__err">${icon('alert')}Nobody found for &ldquo;riya#4&rdquo;. Check the tag and try again.</div>
        <div class="dlg__help">Use 2&ndash;32 letters, numbers or underscores.</div>
      </div>
      <div class="dlg__foot">
        <span class="dlg__hint">Simulated &middot; no request is sent</span>
        <button class="btn btn--sm" data-hash="#a/friends">Cancel</button>
        <button class="btn btn--sm btn--accent" data-state="disabled">Send request</button>
      </div>
    </div>
  </div>`;

  const dialogBlock = () => `
  <div class="ovl ovl--dialog">
    <div class="dlg dlg--sm" role="dialog" aria-label="Block user" tabindex="-1">
      <div class="dlg__head" style="color:var(--status-danger)">${icon('lock')}<div><div class="dlg__t" style="color:var(--t1)">Block Riya?</div><div class="dlg__d">You will not see their messages, calls or stream invites, and they cannot add you as a friend. Blocking is local to your account and can be undone.</div></div></div>
      <div class="dlg__foot" style="margin-top:14px">
        <button class="btn btn--sm" data-hash="#a/friends">Cancel</button>
        <button class="btn btn--sm btn--danger" data-toast="Riya blocked (simulated)" data-back="#a/friends">Block</button>
      </div>
    </div>
  </div>`;

  /* ------------------------------------------------------------
     ROUTING TABLES
     ------------------------------------------------------------ */
  const bases = {
    groups: 'groups', rooms: 'rooms', overview: 'overview', text: 'text',
    camera: 'camera', remote: 'remote', popout: 'popout',
    search: 'workspace', palette: 'workspace',
    'dialog/create': 'rooms', 'dialog/leave': 'overview',
    'dialog/addfriend': 'friends', 'dialog/block': 'friends'
  };

  const basesForMembers = { groups: groupsSide, overview: () => members(), text: () => members(), camera: cameraSide, remote: remoteSide, popout: streamSide };

  const mainForS6 = {
    groups: groupsMain, rooms: roomsMain, overview: overviewMain,
    text: textMain, camera: cameraMain, remote: remoteMain, popout: popoutMain
  };

  const ctxForS6 = {
    groups: groupsCtx, rooms: roomsCtx,
    overview: () => ctx(''), text: () => ctx('general'),
    camera: () => ctx('lounge'), popout: () => '',
    remote: remoteCtx
  };

  const overlays = {
    search: searchOverlay, palette: paletteOverlay,
    'dialog/create': dialogCreate, 'dialog/leave': dialogLeave,
    'dialog/addfriend': dialogAddFriend, 'dialog/block': dialogBlock
  };

  const call = (fn, raw, screen) => {
    if (typeof fn !== 'function') return null;
    let html = fn(raw);
    if (html === undefined || html === null) html = fn(screen);
    return (html === undefined || html === null) ? null : html;
  };

  window.Stage6 = {
    baseScreen: (raw) => bases[raw] || raw,
    isStage6: (raw) => Object.prototype.hasOwnProperty.call(bases, raw),
    ctx: (raw, c) => (ctxForS6[raw] && call(ctxForS6[raw], raw, c)) || null,
    members: (raw) => {
      if (raw === 'rooms') return '';
      return call(basesForMembers[raw], raw) || null;
    },
    main: (raw, c) => (raw === 'home' ? null : call(mainForS6[raw], raw, c)),
    overlay: (raw) => (overlays[raw] ? overlays[raw]() : ''),
    hasOverlay: (raw) => !!overlays[raw]
  };

  /* ------------------------------------------------------------
     CONNECTED NAVIGATION + SIMULATED CONTROLS
     ------------------------------------------------------------ */
  const NAV_HASH = {
    home: '#a/home', friends: '#a/friends', messages: '#a/messages',
    rooms: '#a/rooms', notifications: '#a/notifications'
  };

  document.addEventListener('click', (e) => {
    const hashEl = e.target.closest('[data-hash]');
    if (hashEl) {
      if (hashEl.getAttribute('data-state') === 'disabled') { showToast('Not available in the prototype'); return; }
      const to = hashEl.getAttribute('data-hash');
      if (to) location.hash = to;
      return;
    }
    const clearSearch = e.target.closest('[data-clear-search]');
    if (clearSearch) {
      const input = document.getElementById('roomSearch');
      if (input) { input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); }
      return;
    }
    const roomBtn = e.target.closest('.rvc button');
    if (roomBtn && !roomBtn.hasAttribute('data-state')) {
      const label = roomBtn.textContent.replace(/\s+/g, ' ').trim();
      if (/Join voice|Leave voice/.test(label)) {
        const joined = roomBtn.getAttribute('data-joined') === 'true';
        roomBtn.setAttribute('data-joined', joined ? 'false' : 'true');
        roomBtn.innerHTML = joined ? `${icon('phone')}Join voice` : `${icon('phone')}Leave voice`;
        roomBtn.className = joined ? 'btn btn--sm btn--accent' : 'btn btn--sm';
        showToast(joined ? 'Left the room (simulated)' : 'Joined the room (simulated)');
        return;
      }
      if (/Copy invite/.test(label)) { showToast('Invite copied (simulated)'); return; }
    }
    const action = e.target.closest('[data-toast]');
    if (action) {
      showToast(action.getAttribute('data-toast'));
      const back = action.getAttribute('data-back');
      if (back) location.hash = back;
      return;
    }
    const nav = e.target.closest('.rail__item[data-nav]');
    if (nav) {
      const id = nav.getAttribute('data-nav');
      if (id === 'rooms') { location.hash = '#a/rooms'; return; }
      if (NAV_HASH[id]) { location.hash = NAV_HASH[id]; return; }
    }
    if (e.target.closest('.rail__foot .rail__item')) { location.hash = '#a/settings'; return; }
    if (e.target.closest('.srv')) {
      const tile = e.target.closest('.srv');
      const name = (tile.getAttribute('aria-label') || tile.textContent).trim();
      if (name && name !== 'Gaming') { showToast(name + ' workspace · simulated only'); return; }
      location.hash = '#a/overview';
      return;
    }
    const chip = e.target.closest('.rvchip');
    if (chip && !chip.closest('.searchovl__scopes')) {
      chip.parentElement.querySelectorAll('.rvchip').forEach(x => x.removeAttribute('data-on'));
      chip.setAttribute('data-on', 'true');
      return;
    }
    const toggle = e.target.closest('.toggle');
    if (toggle) { toggle.setAttribute('data-on', toggle.getAttribute('data-on') === 'true' ? 'false' : 'true'); return; }
    const radio = e.target.closest('[data-radio]');
    if (radio) {
      radio.parentElement.querySelectorAll('[data-radio]').forEach(x => x.removeAttribute('data-on'));
      radio.setAttribute('data-on', 'true');
      return;
    }
    const simBtn = e.target.closest('#main button, #ctx button');
    if (simBtn && !simBtn.hasAttribute('data-state') && !simBtn.hasAttribute('data-hash') && !simBtn.hasAttribute('data-toast')) {
      const label = (simBtn.getAttribute('aria-label') || simBtn.textContent || '').replace(/\s+/g, ' ').trim();
      if (label) showToast(label + ' · simulated');
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target.id !== 'roomSearch') return;
    const q = e.target.value.trim().toLowerCase();
    let shown = 0;
    document.querySelectorAll('.rv__grid .rvc').forEach((card) => {
      const hit = !q || card.textContent.toLowerCase().includes(q);
      card.hidden = !hit;
      if (hit) shown += 1;
    });
    const empty = document.getElementById('roomEmpty');
    if (empty) empty.hidden = !q || shown > 0;
  });

  let lastBaseHash = '#a/home';
  addEventListener('hashchange', () => {
    const stage6 = window.Stage6;
    const raw = (location.hash || '#a/home').replace(/^#([abc])\//, '');
    if (stage6 && !stage6.hasOverlay(raw)) lastBaseHash = location.hash;
  });

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key.toLowerCase() === 'k') {
      e.preventDefault(); location.hash = '#a/palette'; return;
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'f') {
      e.preventDefault(); location.hash = '#a/search'; return;
    }
    if (e.ctrlKey && e.key === ',') {
      e.preventDefault(); location.hash = '#a/settings'; return;
    }
    if (e.key === 'Escape') {
      const s6 = window.Stage6;
      const raw = (location.hash || '#a/home').replace(/^#([abc])\//, '');
      if (s6.hasOverlay(raw)) location.hash = lastBaseHash || ('#a/' + s6.baseScreen(raw));
      return;
    }
    const dialog = document.querySelector('#overlay [role=dialog]');
    if (dialog) {
      const items = [...document.querySelectorAll('#overlay .pal__item, #overlay .res')]
        .filter(el => el.hasAttribute('data-hash') && el.getAttribute('data-state') !== 'disabled');
      if (items.length) {
        const current = items.findIndex(el => el.getAttribute('data-sel') === 'true');
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const delta = e.key === 'ArrowDown' ? 1 : -1;
          const next = current < 0 ? 0 : (current + delta + items.length) % items.length;
          items.forEach(el => el.removeAttribute('data-sel'));
          items[next].setAttribute('data-sel', 'true');
          items[next].scrollIntoView({ block: 'nearest' });
          e.preventDefault(); return;
        }
        if (e.key === 'Enter') {
          const selected = items.find(el => el.getAttribute('data-sel') === 'true') || items[0];
          selected.click(); e.preventDefault(); return;
        }
      }
    }
    const active = document.activeElement;
    if ((e.key === 'Enter' || e.key === ' ') && active && active.hasAttribute('data-hash')) {
      active.click(); e.preventDefault();
    }
  });

  let toastTimer = null;
  function showToast(text) {
    const host = document.querySelector('.app');
    if (!host) return;
    let el = document.querySelector('.s6toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 's6toast';
      el.setAttribute('role', 'status');
      host.appendChild(el);
    }
    el.innerHTML = `${icon('check')}<div><b>${text}</b></div><span>Simulated &middot; not saved</span>`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), 3800);
  }
})();
