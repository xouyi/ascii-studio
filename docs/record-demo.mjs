// Records the landing-page demo videos: public/demo.mp4 (1920x1080, 60 fps), public/demo-mobile.mp4 (1080x1350, 60 fps)
// and their posters (demo-poster.jpg, demo-mobile-poster.jpg). "Screen Studio" style: gliding cursor, spring camera.
//
// How to re-run (Bun only, no downloads; needs ffmpeg and a Playwright Chromium in ~/.cache/ms-playwright):
//   1. mkdir WORK && cd WORK && bun add playwright-core && cp <repo>/docs/record-demo.mjs .
//   2. serve a static build of the site (the app lives at /app/, /app/?demo=1 opens the demo scene) on 127.0.0.1:5192:
//        (cd dist && python3 -m http.server 5192 --bind 127.0.0.1)       # stop later with: pkill -f "http.serve[r] 5192"
//   3. WORK=$PWD bun record-demo.mjs capture     # ~3 min: drives the app, logs pointer + events, records a screencast
//      WORK=$PWD OUT=/abs/path/public bun record-demo.mjs compose   # ~6 min: camera + cursor per output frame, encodes both mp4
//         (OUT defaults to ../public next to this file; SITE overrides the URL; ONLY=30 renders every 30th frame as PNG into WORK/prev)
//      WORK=$PWD OUT=/abs/path/public bun record-demo.mjs check     # sizes + a contact-sheet command
//
// Real 60 fps: headless Chromium's CDP screencast tops out near 30 fps, so the capture runs the page at 1/K speed
// (K = 6): an init script scales performance.now, Date.now, setTimeout and setInterval, CDP Animation.setPlaybackRate
// slows requestAnimationFrame timestamps, CSS transitions and Web Animations. The scripted pointer path runs on the
// same slowed clock. The screencast delivers ~29 distinct frames per real second = ~170 per second of video time, and
// compose gives each of the 60 output frames per second a different source frame (the nearest in time).
// The scene is an 8 s loop and the video is 24 s = 3 loops. Capture starts with the scene at 0:00.0 and ends with the
// same look / tab / scroll / cursor, so the last frame flows into the first.
// The cursor and click ripple are NOT in the screencast: they are drawn in compose from the logged pointer path.
import {chromium} from 'playwright-core';
import fs from 'node:fs'; import path from 'node:path'; import {execSync} from 'node:child_process';

const WORK = process.env.WORK || '/tmp/demo-work', SITE = process.env.SITE || 'http://127.0.0.1:5192/app/?demo=1';
const OUT = process.env.OUT || path.resolve(import.meta.dir, '../public');
const CHROME = process.env.CHROME || execSync('find ~/.cache/ms-playwright -path "*chromium-*" -name chrome -type f | head -1').toString().trim();
const FR = path.join(WORK, 'frames');
const W = 1600, H = 900, DSF = +(process.env.DSF || 2), K = +(process.env.K || 6), FPS = 60, DUR = +(process.env.DUR || 24);
const START = {x: 880, y: 540};
const stage = process.argv[2] || 'capture';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const launch = () => chromium.launch({executablePath: CHROME, args: ['--no-sandbox', '--hide-scrollbars']});

// Page time warp (everything except rAF timestamps and CSS animations, which Animation.setPlaybackRate scales).
const warp = `(()=>{const K=${K};const rp=performance.now.bind(performance),rd=Date.now.bind(Date),d0=rd();
performance.now=()=>rp()/K;const RD=Date;Date.now=()=>d0+(rd()-d0)/K;
class WD extends RD{constructor(...a){if(a.length)super(...a);else super(Date.now())}}WD.now=Date.now;window.Date=WD;
const st=window.setTimeout.bind(window),si=window.setInterval.bind(window);
window.setTimeout=(f,ms,...a)=>st(f,(ms||0)*K,...a);window.setInterval=(f,ms,...a)=>si(f,(ms||0)*K,...a);})();`;

if (stage === 'capture') {
  fs.rmSync(FR, {recursive: true, force: true}); fs.mkdirSync(FR, {recursive: true});
  const b = await launch();
  const ctx = await b.newContext({viewport: {width: W, height: H}, deviceScaleFactor: DSF});
  if (K > 1) await ctx.addInitScript(warp);
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Animation.enable'); await cdp.send('Animation.setPlaybackRate', {playbackRate: 1 / K});
  await p.goto(SITE);
  const playhead = p.locator('[role=slider][aria-label=Playhead]'); await playhead.waitFor(); await p.waitForTimeout(1500 * Math.min(K, 3));
  const toggle = () => p.evaluate(() => { document.querySelector('button[aria-label=Pause],button[aria-label=Play]').click(); });
  // scene to 0:00.0 and paused; it is started at T0 below so scene time == video time (mod 8)
  await toggle(); await playhead.focus(); await p.keyboard.press('Home'); await p.waitForTimeout(400 * K);
  if (+await playhead.getAttribute('aria-valuenow') !== 0) throw new Error('playhead not at 0');
  await p.mouse.move(START.x, START.y); await p.evaluate(() => document.activeElement?.blur());
  await p.waitForTimeout(300 * K);

  // Safety net: tooltips (Other formats / Save MP4 ...) must never show in the video. The path below also avoids them,
  // and `tips` reports every moment one would have opened.
  await p.addStyleTag({content: '[data-reka-popper-content-wrapper]:has([role=tooltip]){display:none!important}'});
  const crypto = await import('node:crypto');
  const frames = []; let n = 0;
  cdp.on('Page.screencastFrame', f => {
    const name = `f${String(n++).padStart(5, '0')}.jpg`, buf = Buffer.from(f.data, 'base64');
    fs.writeFileSync(path.join(FR, name), buf);
    frames.push({name, t: f.metadata.timestamp, h: crypto.createHash('md5').update(buf).digest('hex')});
    cdp.send('Page.screencastFrameAck', {sessionId: f.sessionId}).catch(() => {});
  });
  await cdp.send('Page.startScreencast', {format: 'jpeg', quality: 88, maxWidth: W * DSF, maxHeight: H * DSF, everyNthFrame: 1});
  await sleep(600 * K);
  await toggle(); const T0 = Date.now();           // scene time 0 == video time 0
  const vt = () => (Date.now() - T0) / 1000 / K;   // video seconds since T0
  let S = 0;                                       // scheduled video time
  const at = async v => { const ms = T0 + v * K * 1000 - Date.now(); if (ms > 1) await sleep(ms); };
  const wait = async d => { S += d; await at(S); };
  const mlog = [], clicks = [], ev = {}, checks = [], tips = [];
  let cx = START.x, cy = START.y;
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const mark = name => { ev[name] = +vt().toFixed(3); };
  // eased glide along a slight arc for `dur` video seconds; onStep(x,y) is called every few samples
  async function glide(x, y, dur, {arc = 1, onStep, mapX} = {}) {
    await at(S); const x0 = cx, y0 = cy, dx = x - x0, dy = y - y0, d = Math.hypot(dx, dy) || 1, nx = -dy / d, ny = dx / d;
    const bow = Math.min(60, d * .08) * arc, s0 = vt(); let i = 0;
    for (;;) {
      const u = Math.min(1, (vt() - s0) / dur), e = ease(u), k = Math.sin(Math.PI * e) * bow;
      const px = x0 + dx * e + nx * k, py = y0 + dy * e + ny * k;
      await p.mouse.move(mapX ? mapX(px) : px, py); mlog.push({t: Date.now() / 1000, x: px, y: py}); cx = px; cy = py;
      if (onStep && i++ % 6 === 0) await onStep(px, py);
      if (u >= 1) break; await sleep(4);
    }
    cx = x; cy = y; S = Math.max(S, s0) + dur;
  }
  const click = async () => { await at(S); await p.mouse.down(); clicks.push(+vt().toFixed(3)); mlog.push({t: Date.now() / 1000, x: cx, y: cy}); await wait(.09); await p.mouse.up(); };
  const ctr = async loc => { const r = await loc.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  const noTip = async label => { const c = await p.locator('[role=tooltip]').count(); if (c) tips.push(`${label}@${vt().toFixed(2)}`); };
  const poll = setInterval(() => noTip('poll').catch(() => {}), 120);   // any tooltip visible at any time is reported
  const clickOn = async (loc, {move = .6, rest = .16, label} = {}) => {
    const [x, y] = await ctr(loc); await glide(x, y, move); await wait(rest); await noTip(label || 'click'); await click();
  };
  const card = name => p.locator('button', {hasText: new RegExp('^\\s*' + name + '\\s*$')}).first();

  await wait(.5);
  // --- presets: 4 clearly different looks
  ev.presets = [];
  for (const name of ['Cinematic', 'Retro terminal', 'Vapor drift', 'Heat and bass']) {
    const m0 = vt(); await clickOn(card(name), {move: .5, rest: .12, label: name});
    ev.presets.push({move: +m0.toFixed(3), click: clicks.at(-1)}); await wait(.7);
  }
  // --- Look tab, Columns drag
  mark('lookMove'); await clickOn(p.getByRole('tab', {name: 'Look'}), {move: .6}); mark('lookClick'); await wait(.3);
  const thumb = p.locator('aside [role=slider]').first();
  const lo = +await thumb.getAttribute('aria-valuemin'), hi = +await thumb.getAttribute('aria-valuemax'), v0 = +await thumb.getAttribute('aria-valuenow');
  const root = await p.locator('aside [data-slot=slider]').first().boundingBox();
  const vx = v => root.x + 10 + (v - lo) / (hi - lo) * (root.width - 20);
  const val = async () => +await thumb.getAttribute('aria-valuenow');
  const [tx, ty] = await ctr(thumb); mark('sliderMove'); await glide(tx, ty, .55); await wait(.12);
  await at(S); await p.mouse.down(); clicks.push(+vt().toFixed(3)); mark('dragStart'); await wait(.1);
  const low = Math.max(lo + 10, Math.round(v0 * .5)), high = Math.min(hi - 10, Math.round(v0 * 1.5));
  const reach = async (v, dur) => { await glide(vx(v), ty, dur, {arc: 0}); await wait(.05); const got = await val(); checks.push(`columns target ${v} got ${got}`); if (Math.abs(got - v) > 8) throw new Error(`Columns slider: wanted ${v}, got ${got}`); return got; };
  const gDown = await reach(low, .7); await wait(.2);
  const gUp = await reach(high, .9); await wait(.2);
  await reach(v0, .7); await wait(.1);
  if (!(gDown < v0 - 15 && gUp > v0 + 15)) throw new Error('Columns did not change enough ' + [v0, gDown, gUp]);
  await p.mouse.up(); mark('dragEnd'); await wait(.3);
  // --- Compare
  mark('cmpMove'); await clickOn(p.getByRole('button', {name: 'Compare with original'}), {move: .6}); mark('cmpOn'); await wait(.45);
  const handle = p.locator('[data-slot=image-compare-handle]');
  const dev = {max: 0}; const divX = () => p.evaluate(() => { const r = document.querySelector('[data-slot=image-compare-divider]').getBoundingClientRect(); return r.x + r.width / 2; });
  const tighten = async px => { await sleep(8); const d = await divX(); dev.max = Math.max(dev.max, Math.abs(d - px)); if (Math.abs(d - px) > 9) throw new Error(`divider ${d} vs cursor ${px} mid-drag`); };
  const [hx, hy] = await ctr(handle); mark('handleMove'); await glide(hx, hy, .5); await wait(.1);
  await at(S); await p.mouse.down(); clicks.push(+vt().toFixed(3)); mark('divStart'); await wait(.08);
  // The compare frame is a slider whose pointer->value scale leaves a thumb-width margin on each side and whose value
  // steps in whole percent: to put the divider LINE under the drawn cursor, the real pointer is sent to mapX(cursor x).
  const fr = await p.locator('[data-slot=image-compare]').boundingBox(), mapX = px => fr.x + 10 + (px - fr.x) / fr.width * (fr.width - 20);
  const dleg = async (x, dur) => { await glide(x, hy, dur, {arc: 0, mapX, onStep: async px => tighten(px)}); await wait(.03); const d = await divX(); dev.max = Math.max(dev.max, Math.abs(d - x)); checks.push(`divider target ${x} actual ${d.toFixed(1)}`); if (Math.abs(d - x) > 6) throw new Error(`divider ${d} vs pointer ${x}`); };
  await dleg(480, .6); await wait(.12); await dleg(900, .9); await wait(.12); await dleg(hx, .5);
  await p.mouse.up(); mark('divEnd'); await wait(.2);
  mark('cmpOffMove'); await clickOn(p.getByRole('button', {name: 'Compare with original'}), {move: .55}); mark('cmpOff'); await wait(.4);
  // --- Export menu
  mark('expMove'); await clickOn(p.getByRole('button', {name: 'More export options'}), {move: .8, rest: .1}); mark('expClick');
  await wait(.3); if (!await p.locator('[role=menu]').count()) throw new Error('export menu did not open'); await wait(.7);
  await p.keyboard.press('Escape'); await p.evaluate(() => document.activeElement?.blur()); mark('expClose');
  // --- back to Presets, original look; leave the header downwards first so no header tooltip (Save MP4 ...) opens
  await glide(1485, 120, .3, {arc: 0});
  await clickOn(p.getByRole('tab', {name: 'Presets'}), {move: .5, rest: .1}); mark('presetsTab'); await wait(.35);
  await noTip('after-export');
  mark('cozyMove'); await clickOn(card('Cozy night'), {move: .6, rest: .12}); mark('cozyClick'); await wait(.3);
  mark('homeMove'); await glide(START.x, START.y, .9); mark('home');
  if (S > DUR - .3) throw new Error(`script too long: ${S} > ${DUR}`);
  await wait(DUR - S);
  clearInterval(poll); const t1 = Date.now();
  await cdp.send('Page.stopScreencast'); await sleep(500);
  const phase = +await playhead.getAttribute('aria-valuenow');
  const sel = await p.locator('button', {hasText: /^\s*Cozy night/}).first().evaluate(e => e.outerHTML.slice(0, 300));
  const tab = await p.locator('[role=tab][aria-selected=true]').first().innerText();
  fs.writeFileSync(path.join(WORK, 'meta.json'), JSON.stringify({frames, mlog, clicks, ev, T0: T0 / 1000, t1: t1 / 1000, W, H, DSF, K, FPS, DUR, START, checks, devMax: dev.max, tips, phase, tab}));
  console.log({frames: frames.length, firstFrameVsT0: (frames[0].t - T0 / 1000).toFixed(2), events: ev, checks, dividerDevMax: dev.max, tooltipsSeen: tips, scenePhaseAtEnd: phase, tab, selected: sel});
  await b.close();
}

if (stage === 'compose') {
  const m = JSON.parse(fs.readFileSync(path.join(WORK, 'meta.json')));
  const {frames, mlog, clicks, ev, T0, K, DUR, START} = m; const N = Math.round(DUR * FPS);
  const sub = process.env.ONLY ? +process.env.ONLY : 0;
  // ---- camera shots: view rectangle in page css px {x, y, w}; height follows the output aspect
  const D = (x, y, w) => ({x, y, w}), A = {d: 9 / 16, m: 5 / 4};
  const SH = {
    d: {full: D(0, 0, 1600), prev: D(0, 49, 1220), exp: D(873, 0, 727)},
    m: {pic: D(500, 58, 520), cards: D(1008, 160, 592), top: D(920, 50, 680), cmpA: D(620, 49, 600), cmpB: D(360, 49, 600), exp: D(1040, 0, 560)},
  };
  const P = ev.presets;
  const track = {
    d: [[0, SH.d.full], [ev.dragEnd + .05, SH.d.prev], [ev.cmpOff + .12, SH.d.exp], [ev.expClose + .1, SH.d.full]],
    m: [[0, SH.m.pic, 1]],
  };
  for (const e of P) track.m.push([e.move - .02, SH.m.cards, 1], [e.click + .22, SH.m.pic, 1]);
  track.m.push([ev.lookMove - .02, SH.m.top, 1], [ev.cmpMove - .02, SH.m.cmpA, 1], [ev.handleMove - .05, SH.m.cmpB, 1], [ev.divEnd + .25, SH.m.cmpA, 1],
    [ev.cmpOffMove, SH.m.cmpA, 1], [ev.expMove - .05, SH.m.exp, 1], [ev.expClose + .1, SH.m.top, 1], [ev.cozyMove - .02, SH.m.cards, 1], [ev.cozyClick + .35, SH.m.pic, 1]);
  track.m.sort((a, b) => a[0] - b[0]);
  const sd = (c, tg, v, st, dt) => { const w = 2 / st, e = Math.exp(-w * dt), ch = c - tg, tmp = (v + w * ch) * dt; return [tg + (ch + tmp) * e, (v - w * tmp) * e]; };
  function camPath(kind) {
    const ar = A[kind], out = []; let ti = 0, s = null, v = [0, 0, 0], tgt = null; const ST = .4;
    const ctrOf = sh => [sh.x + sh.w / 2, sh.y + sh.w * ar / 2, sh.w];
    for (let i = 0; i < N; i++) {
      const t = i / FPS;
      while (ti < track[kind].length && track[kind][ti][0] <= t + 1e-9) { const [, sh, cut] = track[kind][ti++]; tgt = ctrOf(sh); if (cut || !s) { s = [...tgt]; v = [0, 0, 0]; } }
      for (let q = 0; q < 8; q++) for (let k = 0; k < 3; k++) [s[k], v[k]] = sd(s[k], tgt[k], v[k], ST, 1 / FPS / 8);
      const vw = Math.min(W, s[2]), vh = vw * ar; out.push({cx: Math.min(W - vw / 2, Math.max(vw / 2, s[0])), cy: Math.min(H - vh / 2, Math.max(vh / 2, s[1])), vw});
    }
    return out;
  }
  const cams = {d: camPath('d'), m: camPath('m')};
  // ---- pointer path per output frame (interpolated from the logged samples; video time = (t - T0) / K)
  const ml = [{t: -1e9, x: START.x, y: START.y}, ...mlog.map(q => ({t: (q.t - T0) / K, x: q.x, y: q.y})), {t: 1e9, x: START.x, y: START.y}];
  const cur = []; { let j = 0; for (let i = 0; i < N; i++) { const t = i / FPS; while (ml[j + 1].t < t) j++; const a = ml[j], b = ml[j + 1], u = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))); cur.push([a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u]); } }
  // ---- source frame per output frame: nearest in time, strictly increasing index (no repeats unless unavoidable)
  const ft = frames.map(f => (f.t - T0) / K); const pick = []; { let last = -1;
    for (let i = 0; i < N; i++) { const t = i / FPS; let j = Math.max(last, 0); while (j + 1 < frames.length && ft[j + 1] <= t) j++;
      if (j + 1 < frames.length && Math.abs(ft[j + 1] - t) < Math.abs(ft[j] - t)) j++;
      if (j <= last && last + 1 < frames.length && ft[last + 1] - t < 1.5 / FPS) j = last + 1;
      pick.push(j); last = j; } }
  let dupIdx = 0, dupHash = 0; for (let i = 1; i < N; i++) { if (pick[i] === pick[i - 1]) dupIdx++; else if (frames[pick[i]].h === frames[pick[i - 1]].h) dupHash++; }
  const maxErr = Math.max(...pick.map((j, i) => Math.abs(ft[j] - i / FPS)));
  console.log(`output frames ${N}; repeated source frame ${dupIdx} (${(100 * dupIdx / N).toFixed(2)}%), identical-content neighbours ${dupHash}; max time error ${(maxErr * 1000).toFixed(1)} ms; source frames ${frames.length} (${(frames.length / DUR).toFixed(0)} per video s)`);
  const server = Bun.serve({port: 5195, hostname: '127.0.0.1', fetch: r => {
    const u = new URL(r.url); if (u.pathname === '/x.html') return new Response('<body style="margin:0"><canvas id=cd width=1920 height=1080></canvas><canvas id=cm width=1080 height=1350></canvas>', {headers: {'content-type': 'text/html'}});
    const f = path.join(FR, decodeURIComponent(u.pathname.slice(1))); return fs.existsSync(f) ? new Response(Bun.file(f)) : new Response('', {status: 404}); }});
  const b = await launch(); const pg = await b.newPage({viewport: {width: 1920, height: 1350}}); await pg.goto('http://127.0.0.1:5195/x.html');
  const enc = (name, crf) => Bun.spawn(['ffmpeg', '-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-vf', 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-r', String(FPS),
    '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', '-an', path.join(OUT, name)], {stdin: 'pipe', stdout: 'inherit', stderr: 'inherit'});
  const ed = sub ? null : enc('demo.mp4', +(process.env.CRF_D || 25)), em = sub ? null : enc('demo-mobile.mp4', +(process.env.CRF_M || 25));
  const render = i => pg.evaluate(async ([name, cd, cm, cu, clk, t, W, png]) => {
    if (window.nm !== name) { const im = new Image(); im.src = '/' + name; await im.decode(); window.im = im; window.nm = name; }
    const im = window.im, k = im.width / W; const res = [];
    for (const [id, cam, ow, oh, mob] of [['cd', cd, 1920, 1080, 0], ['cm', cm, 1080, 1350, 1]]) {
      const cv = document.getElementById(id), g = cv.getContext('2d'); const vw = cam.vw, vh = vw * oh / ow, x0 = cam.cx - vw / 2, y0 = cam.cy - vh / 2, s = ow / vw, ms = mob ? 1.15 : 1;
      g.imageSmoothingQuality = 'high'; g.drawImage(im, x0 * k, y0 * k, vw * k, vh * k, 0, 0, ow, oh);
      for (const c of clk) { const a = (t - c) / .6; if (a < 0 || a >= 1) continue; const e = 1 - Math.pow(1 - a, 3), r = (4 + 18 * e) * s * ms;
        g.beginPath(); g.arc((cu[0] - x0) * s, (cu[1] - y0) * s, r, 0, 7); g.fillStyle = `rgba(255,255,255,${.25 * (1 - a)})`; g.fill(); g.lineWidth = 2 * s * .8; g.strokeStyle = `rgba(255,255,255,${.9 * (1 - a)})`; g.stroke(); }
      const px = (cu[0] - x0) * s, py = (cu[1] - y0) * s;
      if (px > -40 && py > -40 && px < ow + 40 && py < oh + 40) { // arrow; its tip (4, 2.5) in a 24-unit box sits exactly on the pointer hotspot
        const u = 26 * s * ms / 24; g.save(); g.translate(px, py); g.scale(u, u); g.translate(-4, -2.5);
        g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 3 * u; g.shadowOffsetY = 2 * u;
        const pth = new Path2D('M4 2.5v17l4.6-4.2 3 6.6 3-1.4-3-6.4h6.2z'); g.fillStyle = '#fff'; g.fill(pth); g.shadowColor = 'transparent';
        g.lineJoin = 'round'; g.lineWidth = 1.6; g.strokeStyle = '#111'; g.stroke(pth); g.restore(); }
      res.push(cv.toDataURL(png ? 'image/png' : 'image/jpeg', .96).split(',')[1]);
    }
    return res; }, [frames[pick[i]].name, cams.d[i], cams.m[i], cur[i], clicks, i / FPS, W, !!sub]);
  if (sub) fs.mkdirSync(path.join(WORK, 'prev'), {recursive: true});
  for (let i = 0; i < N; i += sub || 1) {
    const [d, mo] = (await render(i)).map(s => Buffer.from(s, 'base64'));
    if (sub) { fs.writeFileSync(path.join(WORK, 'prev', `d${String(i).padStart(5, '0')}.png`), d); fs.writeFileSync(path.join(WORK, 'prev', `m${String(i).padStart(5, '0')}.png`), mo); }
    else { ed.stdin.write(d); em.stdin.write(mo); if (i === 0) { fs.writeFileSync(path.join(WORK, 'first-d.jpg'), d); fs.writeFileSync(path.join(WORK, 'first-m.jpg'), mo); } if (i % 120 === 0) { await ed.stdin.flush(); await em.stdin.flush(); console.log('frame', i, '/', N); } }
  }
  if (!sub) { await ed.stdin.end(); await em.stdin.end(); await ed.exited; await em.exited;
    execSync(`ffmpeg -y -v error -i ${WORK}/first-d.jpg -q:v 5 ${OUT}/demo-poster.jpg`); execSync(`ffmpeg -y -v error -i ${WORK}/first-m.jpg -q:v 5 ${OUT}/demo-mobile-poster.jpg`); }
  await b.close(); server.stop();
}

if (stage === 'check') {
  for (const f of ['demo.mp4', 'demo-mobile.mp4', 'demo-poster.jpg', 'demo-mobile-poster.jpg']) console.log(f, (fs.statSync(path.join(OUT, f)).size / 1e6).toFixed(2), 'MB');
  console.log('contact sheet: ffmpeg -i demo.mp4 -vf "fps=2,scale=480:-1,drawtext=text=%{pts\\:hms}:x=4:y=4:fontcolor=white,tile=6x8" -frames:v 1 sheet.jpg');
}
