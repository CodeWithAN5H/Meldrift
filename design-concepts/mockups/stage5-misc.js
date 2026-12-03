/* ============================================================
   CONCEPT A — STAGE 5 SCREENS / PART 2
   Streaming · Settings
   ============================================================ */

const streamSide = () => `
  <div class="members__head"><span class="members__title">Stream chat</span><span class="members__count">12</span></div>
  <div class="vchat">
    ${vmsg('Ansh', '21:30', '1080p60 is clean tonight.')}
    ${vmsg('Meera', '21:31', 'Clip that last corner, that was clean.')}
    ${vmsg('Riya', '21:33', 'Bitrate is holding at 6.2.')}
    ${vmsg('Dev', '21:34', 'Game audio is not looped back, good.')}
    ${vmsg('Tara', '21:36', 'Lobby is still open after this run.')}
  </div>
  <div class="vcomposer">
    <div class="field">Message #clips-and-screenshots</div>
    <button class="vbtn vbtn--send" aria-label="Send">${ico('send')}</button>
  </div>`;

const streamingMain = () => `
  <div class="mainbar">
    <span class="mainbar__title">Clips &amp; Streams</span>
    <span class="mainbar__topic">Kabir &middot; streaming to #clips-and-screenshots</span>
    <div class="mainbar__right">
      <button class="btn btn--danger btn--sm">${ico('stop')}Stop stream</button>
      <button class="iconbtn" aria-label="More">${ico('more')}</button>
    </div>
  </div>
  <div class="streamwrap">
    <div class="streamframe">
      <div class="streamframe__bg" style="background-image:url('assets/stream.jpg')"></div>
      <div class="livepill"><span class="dot"></span>LIVE &middot; 1080p60</div>
      <div class="streamframe__stats">
        <div class="stat"><span class="stat__k">BITRATE</span><span class="stat__v">6.2 Mbps</span></div>
        <div class="stat"><span class="stat__k">DROPPED</span><span class="stat__v">0.1%</span></div>
        <div class="stat"><span class="stat__k">UPTIME</span><span class="stat__v">00:42:18</span></div>
      </div>
      <div class="streamframe__bar">
        <div class="viewers">
          <span class="avatar av-img">A</span><span class="avatar av-img">R</span><span class="avatar av-img">M</span>
        </div>
        <span class="viewers__txt">12 watching &middot; 4 in voice</span>
        <div class="streambtns">
          <button class="btn btn--sm">${ico('msg')}Open chat</button>
          <button class="btn btn--sm">${ico('screen')}Picture-in-picture</button>
        </div>
      </div>
    </div>
  </div>`;

/* --- settings ------------------------------------------------- */
const settingsNav = () => `
  <div class="setnav">
    <div class="setnav__title">User settings</div>
    <div class="setnav__item">${ico('users')}My account</div>
    <div class="setnav__item">${ico('msg')}Profile</div>
    <div class="setnav__item">${ico('lock')}Privacy &amp; safety</div>
    <div class="setnav__item">${ico('screen')}Authorized apps</div>
    <div class="setnav__sep"></div>
    <div class="setnav__title">App settings</div>
    <div class="setnav__item">${ico('home')}Appearance</div>
    <div class="setnav__item" data-active="true">${ico('mic')}Voice &amp; video</div>
    <div class="setnav__item">${ico('bell')}Notifications</div>
    <div class="setnav__item">${ico('server')}Keybinds</div>
    <div class="setnav__item">${ico('gear')}Advanced</div>
    <div class="setnav__foot">
      <div class="setnav__item">${ico('x')}Close settings</div>
    </div>
  </div>`;

const setToggle = (title, desc, on) => `
  <div class="setrow">
    <div class="setrow__id"><div class="setrow__t">${title}</div><div class="setrow__d">${desc}</div></div>
    <div class="setrow__ctl"><div class="toggle" data-on="${on}"></div></div>
  </div>`;

const settingsMain = () => `
  <div class="setwrap">
    <div class="sethead">
      <div>
        <div class="sethead__t">Voice &amp; Video</div>
        <div class="sethead__s">Microphone, camera and screen share routing. Changes apply on the next call.</div>
      </div>
    </div>
    <div class="setgrid">
      <div class="setcard">
        <div class="setcard__head"><span class="setcard__title">Voice</span><span class="setcard__note">INPUT &middot; OUTPUT</span></div>
        <div class="setrow">
          <div class="setrow__id"><div class="setrow__t">Microphone</div><div class="setrow__d">Yeti Nano &middot; USB</div></div>
          <div class="setrow__ctl"><div class="select">Default device ${ico('chev-d')}</div></div>
        </div>
        <div class="setrow">
          <div class="setrow__id"><div class="setrow__t">Speaker</div><div class="setrow__d">Schiit Fulla &middot; 48 kHz</div></div>
          <div class="setrow__ctl"><div class="select">Default device ${ico('chev-d')}</div></div>
        </div>
        <div class="setrow">
          <div class="setrow__id"><div class="setrow__t">Input volume</div><div class="setrow__d">Levels peak at &minus;6 dB</div></div>
          <div class="setrow__ctl">
            <div class="meter">${[5,9,13,17,21,14,10,7,12,16,20,15,9,6,11,14,18,12,8,5].map(h => '<i style="height:' + h + 'px"></i>').join('')}</div>
            <span class="setrow__val">72%</span>
          </div>
        </div>
        <div class="setrow">
          <div class="setrow__id"><div class="setrow__t">Voice activity</div><div class="setrow__d">Only transmit while speaking</div></div>
          <div class="setrow__ctl"><div class="toggle" data-on="true"></div></div>
        </div>
        ${setToggle('Noise suppression', 'Filters keyboard and fan noise locally.', 'true')}
        ${setToggle('Echo cancellation', 'Clean up doubled audio on speakers.', 'false')}
      </div>

      <div class="setcard">
        <div class="setcard__head"><span class="setcard__title">Screen share</span><span class="setcard__note setcard__note--accent">AUDIO RULE</span></div>
        <div class="setrow" style="flex-direction:column;align-items:flex-start;gap:8px">
          <div class="setrow__id"><div class="setrow__t">Share audio</div><div class="setrow__d">Voice chat audio is never sent to viewers.</div></div>
          <div style="display:flex;flex-direction:column;gap:2px;width:100%">
            <div class="radio" data-on="true">
              <div class="radio__dot"></div>
              <div><div class="radio__t">App audio only</div><div class="radio__d">Game and media, voice chat excluded</div></div>
              <span class="radio__lock">${ico('lock')}ENFORCED</span>
            </div>
            <div class="radio" data-disabled="true">
              <div class="radio__dot"></div>
              <div><div class="radio__t">All system audio</div><div class="radio__d">Can loop voice chat back to viewers</div></div>
            </div>
          </div>
        </div>
        <div class="setrow">
          <div class="setrow__id"><div class="setrow__t">Resolution &amp; frame rate</div><div class="setrow__d">1080p at 60 fps, capped by source</div></div>
          <div class="setrow__ctl"><div class="select">1080p60 ${ico('chev-d')}</div></div>
        </div>
        <div class="setrow">
          <div class="setrow__id"><div class="setrow__t">Remote control</div><div class="setrow__d">One controller at a time, 20s request expiry</div></div>
          <div class="setrow__ctl"><div class="toggle" data-on="true"></div></div>
        </div>
        ${setToggle('Cursor highlight', 'Show a soft marker where the controller points.', 'true')}
        ${setToggle('Emergency stop shortcut', 'Ctrl + Alt + F12 ends remote control instantly.', 'true')}
      </div>

      <div class="setcard setcard--wide">
        <div class="setcard__head"><span class="setcard__title">Camera</span><span class="setcard__note">2 OF 3 ACTIVE</span></div>
        <div class="setcam">
          <div class="cameraprev" style="background-image:url('assets/cam.jpg')"></div>
          <div class="setcam__rows">
            <div class="setrow">
              <div class="setrow__id"><div class="setrow__t">Camera</div><div class="setrow__d">Logitech Brio 4K &middot; plugged in</div></div>
              <div class="setrow__ctl"><div class="select">Default ${ico('chev-d')}</div></div>
            </div>
            <div class="setrow">
              <div class="setrow__id"><div class="setrow__t">Preview</div><div class="setrow__d">Mirror my camera feed in calls</div></div>
              <div class="setrow__ctl"><div class="toggle" data-on="true"></div></div>
            </div>
            <div class="setrow">
              <div class="setrow__id"><div class="setrow__t">Join with camera off</div><div class="setrow__d">Video calls start muted until you turn it on</div></div>
              <div class="setrow__ctl"><div class="toggle" data-on="true"></div></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
