import { readFileSync, writeFileSync } from 'node:fs';

const b64 = (p) => readFileSync(new URL(`../${p}`, import.meta.url)).toString('base64');

const concepts = [
  {
    tag: 'CONCEPT A',
    name: 'Obsidian Quiet',
    kind: 'Premium minimal gaming',
    sw: ['#0a0b0d', '#13161a', '#7fa6b5'],
    home: 'concept-a/home-1920x1080.png',
    ws: 'concept-a/workspace-1920x1080.png',
    note: 'Near-black neutral surfaces, one muted ice-blue accent, hairline borders, 10px radii, generous whitespace. Centred 2x2 dashboard.',
  },
  {
    tag: 'CONCEPT B',
    name: 'Arc Grid',
    kind: 'Futuristic technical gaming',
    sw: ['#070a0f', '#101823', '#4fd1c5'],
    home: 'concept-b/home-1920x1080.png',
    ws: 'concept-b/workspace-1920x1080.png',
    note: 'Deep blue-black layers, steel hairline rules, ice-teal measurement marks, mono metadata, dense rows, 2-4px corners. No glow.',
  },
  {
    tag: 'CONCEPT C',
    name: 'Hearth',
    kind: 'Balanced premium + warmth',
    sw: ['#101215', '#1a1e24', '#5fa79b'],
    home: 'concept-c/home-1920x1080.png',
    ws: 'concept-c/workspace-1920x1080.png',
    note: 'Warm graphite, layered cards with soft shadow, muted sage-teal accent, 12-18px radii, larger type, role chips, roomier rows.',
  },
];

const col = (c) => `
  <div class="col">
    <div class="colhead">
      <div>
        <div class="tag">${c.tag}</div>
        <div class="name">${c.name}</div>
        <div class="kind">${c.kind}</div>
      </div>
      <div class="swatch">${c.sw.map((s) => `<i class="sw" style="background:${s}"></i>`).join('')}</div>
    </div>
    <div class="shot"><img src="data:image/png;base64,${b64(c.home)}" alt="${c.name} home" /><span>Home</span></div>
    <div class="shot"><img src="data:image/png;base64,${b64(c.ws)}" alt="${c.name} server workspace" /><span>Server workspace</span></div>
    <p class="note">${c.note}</p>
  </div>`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Meldrift redesign — direction comparison</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1920px;height:1080px;overflow:hidden}
body{background:#08090a;color:#e9ebee;font-family:"Segoe UI Variable Text","Segoe UI",sans-serif;-webkit-font-smoothing:antialiased;padding:34px 40px 26px;display:flex;flex-direction:column;gap:14px}
header{display:flex;align-items:flex-end;gap:16px;padding-bottom:12px;border-bottom:1px solid #1b1e22}
h1{font-size:25px;font-weight:650;letter-spacing:-.01em}
h1 span{color:#7d858d;font-weight:400}
.sub{font-size:12px;color:#7d858d;margin-top:4px}

.cols{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;flex:1;min-height:0;align-items:center}
.col{display:flex;flex-direction:column;gap:8px;min-height:0}
.colhead{display:flex;align-items:flex-end;gap:8px}
.tag{font-family:Consolas,monospace;font-size:8.5px;letter-spacing:.16em;color:#7d858d}
.name{font-size:15px;font-weight:650;letter-spacing:-.01em;margin-top:2px}
.kind{font-size:11px;color:#7d858d;margin-top:1px}
.swatch{margin-left:auto;display:flex;gap:3px}
.sw{width:10px;height:10px;border-radius:2px;border:1px solid rgba(255,255,255,.14)}
.shot{position:relative;border:1px solid #20242a;border-radius:6px;overflow:hidden;background:#0b0c0e}
.shot img{display:block;width:100%;height:auto}
.shot span{position:absolute;left:5px;bottom:5px;font-family:Consolas,monospace;font-size:9px;letter-spacing:.1em;text-transform:uppercase;color:#b3bbc2;background:rgba(8,9,10,.85);border:1px solid #2c3138;border-radius:2px;padding:1px 4px}
.note{font-size:11.5px;line-height:1.5;color:#acb4bb;padding-top:2px}
footer{display:flex;align-items:center;gap:12px;border-top:1px solid #1b1e22;padding-top:11px;font-size:11px;color:#7d858d}
footer .dot{width:4px;height:4px;background:#5fa79b;border-radius:50%}
footer .mono{font-family:Consolas,monospace;font-size:8px;letter-spacing:.1em;text-transform:uppercase;color:#5f676f;margin-left:auto}
.meta{margin-left:auto;text-align:right;font-family:Consolas,monospace;font-size:10px;letter-spacing:.12em;color:#6b737b;line-height:1.7;text-transform:uppercase}
</style>
</head>
<body>
<header>
  <div>
    <h1>Meldrift redesign <span>— three visual directions</span></h1>
    <div class="sub">Same planned functionality, three different products. Home and Server Workspace at 1920 &times; 1080.</div>
  </div>
  <div class="meta">v1 &middot; provisional<br />name + icon are placeholders</div>
</header>
<div class="cols">${concepts.map(col).join('')}</div>
<footer>
  <span class="dot"></span>
  Shared decisions preserved: hybrid navigation, pinned servers, channels-first workspace, voice never auto-joins, member panel adapts to width.
  <span class="mono">No app code changed</span>
</footer>
</body>
</html>`;

writeFileSync(new URL('../board.html', import.meta.url), html);
console.log('board.html written', Math.round(html.length / 1024), 'KB');
