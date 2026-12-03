/* ============================================================
   CONCEPT A — STAGE 5 SCREENS / PART 3
   Notifications · Interaction states · routing
   ============================================================ */

const notificationsCtx = () => `
  <div class="ctx__head">
    <div class="ctx__icon">${ico('bell')}</div>
    <div><div class="ctx__title">Inbox</div><div class="ctx__sub">7 unread &middot; 2 requests</div></div>
  </div>
  <div class="ctx__scroll">
    <div class="ch" data-active="true">${ico('bell')}All<span class="ch__badge">7</span></div>
    <div class="ch">${ico('msg')}Mentions<span class="ch__badge">3</span></div>
    <div class="ch">${ico('users')}Friend requests<span class="ch__badge">2</span></div>
    <div class="ch">${ico('video')}Streams<span class="ch__badge">1</span></div>
    <div class="ch">${ico('server')}System</div>
    <div class="cat"><span class="label">Muted</span></div>
    <div class="ch">${ico('hash')}Gaming &middot; mentions only</div>
  </div>
  <div class="ctx__dock">
    <div class="ctx__dockTop"><span class="dot"></span>Quiet hours on</div>
    <div class="ctx__dockSub">23:00 &ndash; 08:00 &middot; desktop only</div>
  </div>`;

const notificationsMain = () => `
  <div class="nothead">
    <div>
      <div class="nothead__t">Inbox</div>
      <div class="nothead__s">7 unread &middot; 2 friend requests waiting</div>
    </div>
    <div class="nothead__mark">${ico('check')}Mark all read</div>
  </div>
  <div class="notwrap">
    <div class="notsec"><span class="label">Today</span></div>
    <div class="notrow">
      <div class="avatar av-32 av-img">I</div>
      <div class="notrow__id">
        <div class="notrow__txt"><b>Ishaan</b> sent you a friend request</div>
        <div class="notrow__meta"><span class="nottag nottag--accent">FRIEND</span>2 mutual servers</div>
        <div class="notrow__acts"><button class="btn btn--sm btn--accent">Accept</button><button class="btn btn--sm">Ignore</button></div>
      </div>
      <span class="notrow__time">2h</span>
    </div>
    <div class="notrow">
      <div class="avatar av-32 av-img">G</div>
      <div class="notrow__id">
        <div class="notrow__txt"><b>Kabir</b> mentioned you in <b>#general</b></div>
        <div class="notrow__meta">Gaming &middot; 14m ago</div>
        <div class="notrow__quote">&ldquo;@Ansh lobby is up, jump in&rdquo;</div>
      </div>
      <span class="notrow__time">14m</span>
    </div>
    <div class="notrow">
      <div class="avatar av-32 av-img">K</div>
      <div class="notrow__id">
        <div class="notrow__txt"><b>Kabir</b> started streaming in <b>Clips &amp; Streams</b></div>
        <div class="notrow__meta">1080p60 &middot; 6 watching</div>
        <div class="notrow__acts"><button class="btn btn--sm">${ico('video')}Watch</button></div>
      </div>
      <span class="notrow__time">32m</span>
    </div>
    <div class="notrow">
      <div class="avatar av-32 av-img">R</div>
      <div class="notrow__id">
        <div class="notrow__txt"><b>Riya</b> started a call in <b>Lounge</b></div>
        <div class="notrow__meta">Voice &middot; 3 connected</div>
        <div class="notrow__acts"><button class="btn btn--sm">${ico('phone')}Join call</button></div>
      </div>
      <span class="notrow__time">40m</span>
    </div>
    <div class="notsec" style="padding-top:12px"><span class="label">Yesterday</span></div>
    <div class="notrow">
      <div class="avatar av-32 av-img">S</div>
      <div class="notrow__id">
        <div class="notrow__txt"><b>Study Group</b> invited you to a server</div>
        <div class="notrow__meta">8 members &middot; notes and focus rooms</div>
        <div class="notrow__acts"><button class="btn btn--sm">View server</button></div>
      </div>
      <span class="notrow__time">1d</span>
    </div>
    <div class="notrow" style="opacity:.62">
      <div class="avatar av-32 av-img">I</div>
      <div class="notrow__id">
        <div class="notrow__txt">You ignored <b>Ishaan</b>&rsquo;s friend request</div>
        <div class="notrow__meta">Request dismissed &middot; 1d ago</div>
      </div>
      <span class="notrow__time"><button class="btn btn--sm btn--ghost">Undo</button></span>
    </div>
  </div>`;

/* --- interaction states --------------------------------------- */
const stButton = (label, text, cls, attr) => `
  <div class="stgroup">
    <span class="stlabel">${label}</span>
    <button class="${cls}" ${attr} style="width:100%">${text}</button>
  </div>`;

const statesMain = () => `
  <div class="stw">
    <div class="sthead">
      <div>
        <div class="sthead__t">Interaction states</div>
        <div class="sthead__s">Buttons, fields, feedback and edge cases at full size. Hover and focus are rendered, not simulated.</div>
      </div>
      <div class="sthead__meta">8PX GRID &middot; 32PX CONTROLS</div>
    </div>
    <section class="stcard">
      <div class="stcard__head"><span class="stcard__title">Buttons</span></div>
      ${stButton('Default', 'Accept request', 'btn', '')}
      ${stButton('Hover', 'Accept request', 'btn', 'data-state="hover"')}
      ${stButton('Focus', 'Accept request', 'btn', 'data-state="focus"')}
      ${stButton('Pressed', 'Accept request', 'btn', 'data-state="pressed"')}
      ${stButton('Disabled', 'Accept request', 'btn', 'data-state="disabled"')}
      ${stButton('Loading', '<span class="spinner"></span>Sending', 'btn', 'data-state="loading"')}
    </section>

    <section class="stcard">
      <div class="stcard__head"><span class="stcard__title">Fields &amp; controls</span></div>
      <div class="stgroup"><span class="stlabel">Default</span><div class="field">${ico('search')}<span class="field__ph">Search messages</span></div></div>
      <div class="stgroup"><span class="stlabel">Focus</span><div class="field" data-state="focus">${ico('search')}<span>night-run</span></div></div>
      <div class="stgroup"><span class="stlabel">Filled</span><div class="field" data-state="filled">${ico('hash')}<span>clips-and-screenshots</span></div></div>
      <div class="stgroup">
        <span class="stlabel">Error</span>
        <div class="field field--error">${ico('alert')}<span>Invalid username</span></div>
        <div class="fieldmsg">${ico('alert')}Use 2&ndash;32 letters or numbers.</div>
      </div>
      <div class="stgroup"><span class="stlabel">Disabled</span><div class="field" data-state="disabled">${ico('lock')}<span class="field__ph">Locked by server owner</span></div></div>
      <div class="stgroup">
        <span class="stlabel">Toggles</span>
        <div class="strow">
          <div class="toggle" data-on="true"></div>
          <div class="toggle"></div>
          <div class="toggle" data-state="disabled"></div>
        </div>
      </div>
      <div class="stgroup">
        <span class="stlabel">Checkboxes</span>
        <div class="strow">
          <span class="check" data-on="true">${ico('check')}</span>
          <span class="check"></span>
          <span class="check" data-state="disabled"></span>
        </div>
      </div>
      <div class="stgroup">
        <span class="stlabel">Radio</span>
        <div class="strow">
          <span class="radio" style="padding:6px 8px" data-on="true"><span class="radio__dot"></span></span>
          <span class="radio" style="padding:6px 8px"><span class="radio__dot"></span></span>
        </div>
      </div>
    </section>

    <section class="stcard">
      <div class="stcard__head"><span class="stcard__title">Feedback</span></div>
      <div class="stgroup">
        <span class="stlabel">Toast</span>
        <div class="toast">${ico('check')}Friend request sent<span class="toast__x">&#10005;</span></div>
      </div>
      <div class="stgroup">
        <span class="stlabel">Warning toast</span>
        <div class="toast toast--warn">${ico('refresh')}Reconnecting &middot; attempt 2</div>
      </div>
      <div class="stgroup">
        <span class="stlabel">Tooltip</span>
        <div class="sttip">Mute</div>
      </div>
      <div class="stgroup">
        <span class="stlabel">Context menu</span>
        <div class="ctxmenu">
          <div class="ctxmenu__item">${ico('msg')}Reply</div>
          <div class="ctxmenu__item">${ico('check')}Mark unread</div>
          <div class="ctxmenu__sep"></div>
          <div class="ctxmenu__item ctxmenu__item--danger">${ico('x')}Block</div>
        </div>
      </div>
      <div class="stgroup">
        <span class="stlabel">Confirmation</span>
        <div class="minimodal">
          <div class="minimodal__t">Leave Gaming?</div>
          <div class="minimodal__d">You will stop receiving messages and voice invites from this server.</div>
          <div class="minimodal__acts"><button class="btn btn--sm">Cancel</button><button class="btn btn--sm btn--danger">Leave</button></div>
        </div>
      </div>
    </section>

    <section class="stcard">
      <div class="stcard__head"><span class="stcard__title">Edge states</span></div>
      <div class="stgroup">
        <span class="stlabel">Incoming call</span>
        <div class="incoming">
          <div class="incoming__row">
            <div class="avatar av-32 av-img">R</div>
            <div><div class="incoming__t">Riya</div><div class="incoming__d">Incoming voice call &middot; Lounge</div></div>
          </div>
          <div class="incoming__acts"><button class="btn btn--sm btn--accent">Accept</button><button class="btn btn--sm btn--danger">Decline</button></div>
        </div>
      </div>
      <div class="stgroup">
        <span class="stlabel">Empty state</span>
        <div class="stempty">
          <div class="stempty__icon">${ico('users')}</div>
          <div class="stempty__t">No friends yet</div>
          <div class="stempty__d">Add someone by username to see them here.</div>
        </div>
      </div>
      <div class="stgroup">
        <span class="stlabel">Loading</span>
        <div>
          <div class="skel"><div class="skel__av"></div><div class="skel__lines"><div class="skel__l"></div><div class="skel__l skel__l--s"></div></div></div>
          <div class="skel"><div class="skel__av"></div><div class="skel__lines"><div class="skel__l"></div><div class="skel__l skel__l--s"></div></div></div>
          <div class="skel"><div class="skel__av"></div><div class="skel__lines"><div class="skel__l"></div><div class="skel__l skel__l--s"></div></div></div>
        </div>
      </div>
      <div class="stgroup">
        <span class="stlabel">Connection lost</span>
        <div class="stbanner">${ico('alert')}You&rsquo;re offline &middot; 2 messages queued</div>
      </div>
      <div class="stgroup">
        <span class="stlabel">Camera off tile</span>
        <div class="vtile" style="height:74px">
          <div class="vtile__feed vtile__feed--off"><span class="vtile__offlabel">Camera off</span></div>
        </div>
      </div>
    </section>
    <div class="stfoot"><span>Static frames &middot; motion paused for capture</span><span>Concept A &middot; Obsidian Quiet</span></div>
  </div>`;

/* --- routing --------------------------------------------------- */
const ctxFor = (s) => {
  if (s === 'friends') return friendsCtx();
  if (s === 'messages') return messagesCtx();
  if (s === 'voice') return ctx('lounge');
  if (s === 'streaming') return ctx('clips');
  if (s === 'notifications') return notificationsCtx();
  if (s === 'settings') return settingsNav();
  if (s === 'states') return '';
  return ctx();
};

const membersFor = (s) => {
  if (s === 'friends') return friendsProfile();
  if (s === 'voice') return voiceSide();
  if (s === 'streaming') return streamSide();
  if (s === 'messages' || s === 'notifications' || s === 'settings' || s === 'states') return '';
  return members();
};

const mainFor = (s, c) => {
  if (s === 'workspace') return workspaceMain();
  if (s === 'friends') return friendsMain();
  if (s === 'messages') return messagesMain();
  if (s === 'voice') return voiceMain();
  if (s === 'streaming') return streamingMain();
  if (s === 'settings') return settingsMain();
  if (s === 'notifications') return notificationsMain();
  if (s === 'states') return statesMain();
  return homeMain(c);
};
