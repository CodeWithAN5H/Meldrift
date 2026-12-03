/* ============================================================
   CONCEPT A — STAGE 5 SCREENS / PART 1
   Friends · Messages · Voice
   Loaded before the main app script; helpers (ico, msgRow, ctx)
   resolve when screens render.
   ============================================================ */

const friendRow = (initial, name, sub, opts = {}) => `
  <div class="frrow" ${opts.sel ? 'data-selected="true"' : ''} ${opts.muted ? 'data-muted="true"' : ''}>
    <div class="avatar av-32 av-img">${initial}</div>
    <div class="frrow__id">
      <div class="frrow__name">${name}</div>
      <div class="frrow__sub">${sub}</div>
    </div>
    <div class="frrow__acts">
      <button class="actbtn" aria-label="Message">${ico('msg')}</button>
      <button class="actbtn" aria-label="Voice call">${ico('phone')}</button>
      <button class="actbtn" aria-label="More"${opts.block ? ' data-hash="#a/dialog/block"' : ''}>${ico('more')}</button>
    </div>
  </div>`;

const friendRequest = (initial, name, when) => `
  <div class="frrow">
    <div class="avatar av-32 av-img">${initial}</div>
    <div class="frrow__id">
      <div class="frrow__name">${name}</div>
      <div class="frrow__sub">Incoming request &middot; ${when}</div>
    </div>
    <div class="frrow__pending">
      <button class="btn btn--sm btn--accent">Accept</button>
      <button class="btn btn--sm">Ignore</button>
    </div>
  </div>`;

const friendsCtx = () => `
  <div class="ctx__head">
    <div class="ctx__icon">${ico('users')}</div>
    <div><div class="ctx__title">Friends</div><div class="ctx__sub">6 total &middot; 4 online</div></div>
  </div>
  <div class="ctx__scroll">
    <div class="ch" data-active="true">${ico('users')}All friends<span class="ch__badge">6</span></div>
    <div class="ch">${ico('msg')}Messages<span class="ch__badge">2</span></div>
    <div class="ch">${ico('bell')}Pending<span class="ch__badge">2</span></div>
    <div class="ch">${ico('lock')}Blocked</div>
    <div class="cat"><span class="label">Shortcuts</span></div>
    <div class="ch">${ico('mic')}Ansh &middot; voice</div>
    <div class="ch">${ico('hash')}Gaming &middot; general</div>
  </div>
  <div class="ctx__dock">
    <div class="ctx__dockTop"><span class="dot"></span>4 friends online</div>
    <div class="ctx__dockSub">Quiet hours &middot; 23:00 &ndash; 08:00</div>
  </div>`;

const friendsMain = () => `
  <div class="mainbar">
    <span class="mainbar__title">Friends</span>
    <span class="mainbar__topic">6 friends &middot; 4 online</span>
    <div class="mainbar__right">
      <div class="addfield" data-hash="#a/dialog/addfriend" role="button" tabindex="0">${ico('users')}<span class="addfield__ph">Add friend by username</span><span class="addfield__hint">ENTER</span></div>
    </div>
  </div>
  <div class="frwrap">
    <div class="frsearchrow">
      <div class="field" style="flex:1">${ico('search')}<span class="field__ph">Search friends</span><span class="field__hint">CTRL F</span></div>
      <button class="btn btn--ghost">${ico('users')}New group</button>
    </div>
    <div class="frsec">
      <div class="frsec__head"><span class="label">Online &mdash; 4</span></div>
      ${friendRow('A', 'Ansh', 'Playing Cyberpunk 2077')}
      ${friendRow('R', 'Riya', 'In voice &middot; Lounge', { sel: true, block: true })}
      ${friendRow('K', 'Kabir', 'Streaming &middot; 1080p60')}
      ${friendRow('M', 'Meera', 'Online &middot; #general')}
    </div>
    <div class="frsec">
      <div class="frsec__head"><span class="label">Pending &mdash; 2</span></div>
      ${friendRequest('I', 'Ishaan', '2h')}
      ${friendRequest('T', 'Tara', '1d')}
    </div>
    <div class="frsec">
      <div class="frsec__head"><span class="label">Offline &mdash; 2</span></div>
      ${friendRow('D', 'Dev', 'Offline &middot; 2d ago', { muted: true })}
      ${friendRow('N', 'Nikhil', 'Offline &middot; 1w ago', { muted: true })}
    </div>
  </div>`;

const friendsProfile = () => `
  <div class="profc">
    <div class="profc__top">
      <div class="avatar av-img" style="width:56px;height:56px;font-size:17px">R</div>
      <div class="profc__name">Riya</div>
      <div class="profc__tag">@riya</div>
      <div class="profc__status"><span class="dot"></span>In voice &middot; Lounge</div>
    </div>
    <div class="profc__body">
      <div class="profc__field"><span class="label">About</span><div class="profc__val">Late-night co-op, mostly racing games. On after nine.</div></div>
      <div class="profc__field"><span class="label">Member since</span><div class="profc__val">March 2024 &middot; 8 servers shared</div></div>
      <div class="profc__field"><span class="label">Roles</span><div class="frchips"><span class="frtag">Member</span><span class="frtag frtag--accent">Lounge</span></div></div>
    </div>
    <div class="profc__actions">
      <button class="btn">${ico('msg')}Message</button>
      <button class="btn btn--accent">${ico('phone')}Voice call</button>
    </div>
    <div class="profc__note">Camera calls &middot; 2 of 3 active<br>Screen share audio excludes voice chat.</div>
  </div>`;

/* --- messages ------------------------------------------------ */
const dmRow = (initial, name, sub, opts = {}) => `
  <div class="dmch" ${opts.active ? 'data-active="true"' : ''}>
    <div class="avatar av-28 av-img">${initial}</div>
    <div class="dmch__id">
      <div class="dmch__n">${name}</div>
      <div class="dmch__s">${sub}</div>
    </div>
    ${opts.badge ? `<span class="dmch__badge">${opts.badge}</span>` : ''}
  </div>`;

const messagesCtx = () => `
  <div class="ctx__head">
    <div class="ctx__icon">${ico('msg')}</div>
    <div><div class="ctx__title">Messages</div><div class="ctx__sub">3 unread</div></div>
    <button class="ctx__add" aria-label="New message">${ico('plus')}</button>
  </div>
  <div class="ctx__scroll">
    <div class="cat"><span class="label">Direct messages</span></div>
    ${dmRow('R', 'Riya', 'Are we still on tonight?', { active: true, badge: '2' })}
    ${dmRow('K', 'Kabir', 'Sent a voice memo')}
    ${dmRow('M', 'Meera', 'Lobby is up whenever')}
    <div class="cat"><span class="label">Group messages</span></div>
    ${dmRow('N', 'Night Owls', '3 friends &middot; 2 unread', { badge: '2' })}
    ${dmRow('S', 'Study Group', 'Notes due at 22:00')}
  </div>
  <div class="ctx__dock">
    <div class="ctx__dockTop"><span class="dot"></span>2 friends typing</div>
    <div class="ctx__dockSub">Read receipts on &middot; desktop only</div>
  </div>`;

const messagesMain = () => `
  <div class="mainbar">
    <div class="dmhead">
      <div class="avatar av-30 av-img">R</div>
      <div class="dmhead__id">
        <div class="dmhead__name">Riya</div>
        <div class="dmhead__sub"><span class="dot" style="margin-right:5px"></span>Active now</div>
      </div>
    </div>
    <div class="mainbar__right">
      <button class="iconbtn" aria-label="Voice call">${ico('phone')}</button>
      <button class="iconbtn" aria-label="Video call">${ico('video')}</button>
      <button class="iconbtn" aria-label="More">${ico('more')}</button>
    </div>
  </div>
  <div class="msgs">
    <div class="daysep"><span>Today</span></div>
    ${msgRow('Riya', 'R', '21:04', 'Hey &mdash; are we still on for nine?', { start: true })}
    ${msgRow('Riya', 'R', '21:05', 'Lobby is up, I can grab it.')}
    ${msgRow('Ansh', 'A', '21:06', 'Nine works. I&rsquo;ll be on voice a bit before.', { start: true })}
    <div class="msg msg--group-start">
      <div class="msg__gutter"><div class="avatar av-36 av-img">R</div></div>
      <div class="msg__body">
        <div class="msg__head"><span class="msg__name">Riya</span><span class="msg__ts">21:09</span></div>
        <div class="msg__text">Sent you the voice memo from last night.</div>
        <div class="attach attach--audio">
          <div class="attach__thumb">${ico('mic')}</div>
          <div style="min-width:0;flex:1">
            <div class="attach__name">lobby-memo.m4a</div>
            <div class="attach__meta">0:42 &middot; voice memo</div>
            <div class="attach__wave">${[3,7,11,6,14,9,5,12,8,15,6,4,10,13,7,3,9,6,11,5,8,12,4,10,7,14,6,9,5,11,8,4].map(h => '<i style="height:' + h + 'px"></i>').join('')}</div>
          </div>
          <button class="actbtn" aria-label="Play voice memo">${ico('play')}</button>
        </div>
      </div>
    </div>
    ${msgRow('Riya', 'R', '21:13', 'Take your time, I&rsquo;m not in a rush.', { start: true })}
    ${msgRow('Ansh', 'A', '21:14', 'On in five.', { start: true })}
  </div>
  <div class="composer-wrap" style="padding-top:0">
    <div class="typing"><span class="typing__dots"><i></i><i></i><i></i></span>Riya is typing&hellip;</div>
    <div class="composer" style="margin-top:7px;margin-bottom:2px">
      ${ico('clip')}<span class="composer__ph">Message @Riya</span>${ico('smile')}<span class="composer__send">${ico('send')}</span>
    </div>
  </div>`;

/* --- voice --------------------------------------------------- */
const vmsg = (name, ts, text) => `
  <div class="vmsg">
    <div class="vmsg__head"><span class="vmsg__name">${name}</span><span class="vmsg__ts">${ts}</span></div>
    <div class="vmsg__txt">${text}</div>
  </div>`;

const voiceParticipant = (initial, name, act, mic) => `
  <div class="mrow">
    <div class="avatar av-30 av-img">${initial}</div>
    <div><div class="mrow__name">${name}</div><div class="mrow__act">${act}</div></div>
    <div class="mrow__mic">${ico(mic)}</div>
  </div>`;

const voiceSide = () => `
  <div class="members__head"><span class="members__title">In voice</span><span class="members__count">4</span></div>
  <div style="padding:6px 8px">
    ${voiceParticipant('A', 'Ansh', 'Playing Cyberpunk 2077', 'mic')}
    ${voiceParticipant('R', 'Riya', 'Speaking &middot; sharing screen', 'mic')}
    ${voiceParticipant('K', 'Kabir', 'Camera off &middot; muted', 'micoff')}
    ${voiceParticipant('M', 'Meera', 'Camera on', 'mic')}
  </div>
  <div class="members__head" style="height:42px;flex:0 0 42px;border-top:1px solid var(--line-soft)">
    <span class="members__title">Lounge chat</span><span class="members__count">4</span>
  </div>
  <div class="vchat">
    ${vmsg('Riya', '21:32', 'Lobby is up, jump in when you can.')}
    ${vmsg('Kabir', '21:34', 'Mic is hot but I&rsquo;m camera off.')}
    ${vmsg('Meera', '21:35', 'Sharing my screen for the route.')}
  </div>
  <div class="vcomposer">
    <div class="field">Message Lounge</div>
    <button class="vbtn vbtn--send" aria-label="Send">${ico('send')}</button>
  </div>`;

const voiceMain = () => `
  <div class="mainbar">
    <span class="mainbar__hash">${ico('head')}</span>
    <span class="mainbar__title">Lounge</span>
    <span class="mainbar__topic">Voice &middot; 4 connected &middot; Game nights</span>
    <div class="mainbar__right">
      <span class="livechip"><span class="dot" style="background:var(--online)"></span>2 cameras on</span>
      <button class="iconbtn" data-on="true" aria-label="Text chat">${ico('msg')}</button>
      <button class="iconbtn" aria-label="Members">${ico('users')}</button>
      <button class="iconbtn" aria-label="More">${ico('more')}</button>
    </div>
  </div>
  <div class="stage">
    <div class="vtile vtile--feature">
      <div class="vtile__feed" style="background-image:url('assets/stream.jpg');opacity:.55"></div>
      <span class="vtile__tag">${ico('screen')}Riya &middot; sharing screen &middot; 1080p60</span>
    </div>
    <div class="vtile">
      <div class="vtile__id">
        <div class="avatar av-img" style="width:56px;height:56px;font-size:16px">K</div>
        <div class="vtile__name">Kabir ${ico('micoff')}</div>
      </div>
      <span class="vtile__tag">${ico('video')}Camera off</span>
    </div>
    <div class="vtile">
      <div class="vtile__feed" style="background-image:url('assets/cam.jpg')"></div>
      <span class="vtile__tag">Meera ${ico('mic')}</span>
    </div>
    <div class="remote">${ico('alert')}Remote control &middot; Ansh is driving Meera&rsquo;s screen<span class="remote__key">CTRL ALT F12</span></div>
    <div class="vdock">
      <button class="vbtn" data-off="true" aria-label="Unmute">${ico('micoff')}</button>
      <button class="vbtn" aria-label="Camera">${ico('video')}</button>
      <button class="vbtn" aria-label="Share screen">${ico('screen')}</button>
      <button class="vbtn" aria-label="Deafen">${ico('head')}</button>
      <span class="vsep"></span>
      <button class="vbtn" aria-label="Remote control">${ico('phone')}</button>
      <button class="vbtn vbtn--end" aria-label="Leave call">${ico('x')}</button>
    </div>
  </div>`;
