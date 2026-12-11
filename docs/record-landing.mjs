// Records the landing page's demo gallery: public/demos/<id>.mp4 (desktop crop) + <id>-m.mp4 (tighter phone crop) + <id>.jpg / <id>-m.jpg
// posters (first frame), and the before/after pair public/demos/before.jpg + after.jpg. Silent (no audio track), H.264, yuv420p, faststart.
// A gliding cursor drives the real app; the cursor and click ripple are drawn afterwards in a compose step (same technique as
// docs/record-hints.mjs and docs/record-demo.mjs: the page runs at 1/K speed so the CDP screencast gets enough frames).
//
// How to run (Bun only; needs ffmpeg and a Playwright Chromium in ~/.cache/ms-playwright):
//   1. mkdir WORK && cd WORK && bun add playwright-core && cp <repo>/docs/record-landing.mjs .
//   2. bun run build in the repo, then serve dist on a free local port (not 5180, which is the dev server):
//        (cd dist && python3 -m http.server 5421 --bind 127.0.0.1)         # stop later with: pkill -f "http.serve[r] 5421"
//   3. WORK=$PWD ORIGIN=http://127.0.0.1:5421 OUT=/abs/path/public/demos bun record-landing.mjs        # every clip + before/after
//        ONLY=looks,export   re-records some clips (ids from the CLIPS table below; ONLY=before-after does just the still pair)
//      (OUT defaults to ../public/demos next to this file; WORK to /tmp/landing-work; K, FPS, DSF can be overridden)
//
// Each clip: capture once at 1120x720 css px (DSF 1.5), then compose two crops of the same frames: `d` (the whole window, 980x630)
// and `m` (a 4:5 crop of the interesting part, 576x720, for phones). Scenes: ?demo=1 is the 8 s procedural snow scene; the
// sequence and look-region clips use ?demo=sequence and ?demo=looks. Nothing is downloaded: the Export clip only opens menus.
//
// Before/after: the app's own compare view. With the O key held the preview shows the original picture (the demo scene's source
// canvas, drawn with the same fit); without it the ASCII render. Both are screenshots of the same preview rectangle of the
// paused scene, so they have identical pixel size and alignment.
import {chromium} from 'playwright-core'
import fs from 'node:fs'; import path from 'node:path'; import {execSync} from 'node:child_process'

const WORK = process.env.WORK || '/tmp/landing-work', ORIGIN = process.env.ORIGIN || 'http://127.0.0.1:5421'
const OUT = process.env.OUT || path.resolve(import.meta.dir, '../public/demos')
const CHROME = process.env.CHROME || execSync('find ~/.cache/ms-playwright -path "*chromium-*" -name chrome -type f | head -1').toString().trim()
const VW = 1120, VH = 720, DSF = +(process.env.DSF || 1.5), K = +(process.env.K || 2), FPS = +(process.env.FPS || 30)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launch = () => chromium.launch({executablePath: CHROME, args: ['--no-sandbox', '--hide-scrollbars']})

// Output crops (css px of the 1120x640 window -> output px). Per-clip `m` overrides the phone crop.
const DESK = {suffix: '', rect: {x: 0, y: 0, w: VW, h: VH}, ow: 980, oh: 630, maxkb: 650}
const PHONE_W = 576, PHONE = (x, y = 0) => ({suffix: '-m', rect: {x, y, w: PHONE_W, h: 720}, ow: 576, oh: 720, maxkb: 420})

const warp = `(()=>{const K=${K};const rp=performance.now.bind(performance),rd=Date.now.bind(Date),d0=rd();
performance.now=()=>rp()/K;const RD=Date;Date.now=()=>d0+(rd()-d0)/K;
class WD extends RD{constructor(...a){if(a.length)super(...a);else super(Date.now())}}WD.now=Date.now;window.Date=WD;
const st=window.setTimeout.bind(window),si=window.setInterval.bind(window);
window.setTimeout=(f,ms,...a)=>st(f,(ms||0)*K,...a);window.setInterval=(f,ms,...a)=>si(f,(ms||0)*K,...a);})();`

// ---- the table. run(h) drives the app; h = {p, wait, glide, click, clickOn, drag, ctr, ...}. The clip is DUR seconds of video time.
// Every clip ends with the app back in its starting state so the loop is seamless.
const CLIPS = [
  {id: 'looks', url: '/app/?demo=1', dur: 10.4, phone: PHONE(544), setup: seekZero, run: async h => {
    const card = n => h.p.locator('aside').getByText(n, {exact: true})
    await h.wait(.4)
    const pick = async n => { await h.clickOn(card(n), {move: .5, rest: .08}); await h.wait(.95) }
    await pick('Neon city'); await pick('High-contrast poster')
    await h.scrollAside(330, .6); await pick('Vaporwave')
    await h.scrollAside(-330, .6); await pick('Cozy night')
  }},
  {id: 'timeline', url: '/app/?demo=1', dur: 12, phone: PHONE(152), setup: seekZero, run: async h => {
    const p = h.p, ph = (await p.locator('[role=slider][aria-label=Playhead]').first().boundingBox()), ry = ph.y + ph.height / 2
    const trimEnd = p.locator('[role=slider][aria-label="Trim end"]')
    const [ex, ey] = await h.ctr(trimEnd)
    await h.wait(.3)
    await h.drag([ph.x + 70, ry], [[ph.x + 330, ry, .8], [ph.x + 150, ry, .5]])            // scrub the playhead along the ruler
    await h.drag([ex, ey], [[ex - 170, ey, .8]]); await h.wait(.3)                            // trim the end of the clip
    await h.drag([ex - 170, ey], [[ex + 10, ey, .6]]); await h.wait(.1)                       // and put it back
    await h.clickOn(p.getByRole('button', {name: 'Play', exact: true}), {move: .5}); await h.wait(.2)
    await h.clickOn(p.getByRole('button', {name: 'Zoom in'}), {move: .5}); await h.wait(.3)
    await h.clickOn(p.getByRole('button', {name: 'Zoom in'}), {move: .2, rest: .05}); await h.wait(.7)
    await h.clickOn(p.getByRole('button', {name: 'Fit to width'}), {move: .4}); await h.wait(.2)
  }},
  {id: 'export', url: '/app/?demo=1', dur: 11.2, phone: PHONE(544), setup: async p => { await seekZero(p); await p.getByRole('tab', {name: 'Export'}).click(); await sleep(300 * K) }, run: async h => {
    const p = h.p, size = p.getByRole('combobox').first()
    const choose = async (opt, wait) => {
      await h.clickOn(size, {move: .5}); await h.wait(.3)
      const o = typeof opt === 'string' ? p.getByRole('option', {name: opt, exact: true}) : p.getByRole('option', {name: opt})
      const lb = await p.locator('[role=listbox]').first().boundingBox(), ob = await o.boundingBox()
      const dy = Math.round(ob.y + ob.height / 2 - (lb.y + lb.height / 2)); if (Math.abs(dy) > 8) await h.scrollAside(dy, .5, '[role=listbox]')
      await h.clickOn(o, {move: .4, rest: .06}); await h.wait(wait)
    }
    await h.wait(.3)
    await choose(/Story/, 1.4)
    await h.clickOn(p.getByRole('button', {name: /More formats/}), {move: .6}); await h.wait(1.4)
    await p.keyboard.press('Escape'); await h.wait(.3)
    await choose('Original', .5)
  }},
  {id: 'sequence', url: '/app/?demo=sequence', dur: 10, phone: PHONE(152), setup: seekZero, run: async h => {
    const p = h.p, pick = async (btn, opt) => { await h.clickOn(btn, {move: .6}); await h.wait(.3); await h.clickOn(p.getByRole('menuitemradio', {name: opt}), {move: .35, rest: .06}); await h.wait(.8) }
    await h.wait(.6)
    await h.clickOn(p.getByRole('button', {name: /^3-city/}), {move: .8}); await h.wait(.4)            // select a picture: its inspector opens
    await pick(p.getByRole('button', {name: 'Motion', exact: true}), 'Zoom in')                          // give it motion
    await h.clickOn(p.getByRole('button', {name: /^Transition after clip 3/}), {move: .6}); await h.wait(.3)   // and change its transition
    await h.clickOn(p.getByRole('button', {name: 'Fade', exact: true}), {move: .35, rest: .06}); await h.wait(1)
    await p.keyboard.press('Escape'); await h.wait(.2)
  }},
  {id: 'regions', url: '/app/?demo=looks', dur: 10.5, phone: PHONE(152), setup: seekZero, run: async h => {
    const p = h.p
    await h.wait(.6)
    await h.clickOn(p.getByRole('button', {name: /^Neon city, look/}), {move: .8}); await h.wait(.5)   // select a look region
    await h.clickOn(p.getByRole('combobox', {name: /Look preset/}).or(p.getByText('Look preset', {exact: true})).first(), {move: .6}); await h.wait(.4)
    await h.clickOn(p.getByRole('option', {name: 'Thermal'}), {move: .4, rest: .06}); await h.wait(2.2)  // give it another look
  }},
]

const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null
const todo = CLIPS.filter(c => !ONLY || ONLY.includes(c.id))
const doStill = !!ONLY && ONLY.includes('before-after') // the landing no longer shows the pair; only made on request
fs.mkdirSync(OUT, {recursive: true}); fs.mkdirSync(WORK, {recursive: true})

// Park the scene at 0:00 and play it, so an 8 s clip is exactly one loop of the scene.
async function seekZero(p) {
  const ph = p.locator('[role=slider][aria-label=Playhead]').first()
  await p.evaluate(() => { const b = document.querySelector('button[aria-label=Pause]'); if (b) b.click() }); await sleep(200 * K)
  await ph.focus(); await p.keyboard.press('Home'); await sleep(200 * K)
}

async function capture(b, c) {
  const dir = path.join(WORK, c.id), FR = path.join(dir, 'frames')
  fs.rmSync(dir, {recursive: true, force: true}); fs.mkdirSync(FR, {recursive: true})
  const ctx = await b.newContext({viewport: {width: VW, height: VH}, deviceScaleFactor: DSF})
  await ctx.addInitScript(warp)
  const p = await ctx.newPage()
  const cdp = await ctx.newCDPSession(p)
  await cdp.send('Animation.enable'); await cdp.send('Animation.setPlaybackRate', {playbackRate: 1 / K})
  await p.goto(ORIGIN + c.url)
  await p.locator('[role=slider][aria-label=Playhead]').first().waitFor(); await p.waitForTimeout(1500 * Math.min(K, 3))
  await p.addStyleTag({content: '[data-reka-popper-content-wrapper]:has([role=tooltip]){display:none!important}'})
  if (c.setup) await c.setup(p)
  const startPt = {x: 640, y: 420}
  await p.mouse.move(startPt.x, startPt.y); await p.evaluate(() => document.activeElement?.blur()); await p.waitForTimeout(300 * K)
  const crypto = await import('node:crypto')
  const frames = []; let n = 0
  cdp.on('Page.screencastFrame', f => {
    const name = `f${String(n++).padStart(5, '0')}.jpg`, buf = Buffer.from(f.data, 'base64')
    fs.writeFileSync(path.join(FR, name), buf)
    frames.push({name, t: f.metadata.timestamp, h: crypto.createHash('md5').update(buf).digest('hex')})
    cdp.send('Page.screencastFrameAck', {sessionId: f.sessionId}).catch(() => {})
  })
  await cdp.send('Page.startScreencast', {format: 'jpeg', quality: 85, maxWidth: Math.round(VW * DSF), maxHeight: Math.round(VH * DSF), everyNthFrame: 1})
  await sleep(300 * K)
  const T0 = Date.now(), vt = () => (Date.now() - T0) / 1000 / K
  if (c.setup === seekZero) await p.evaluate(() => document.querySelector('button[aria-label=Play]')?.click())   // the scene starts at 0:00 with the clip
  let S = 0
  const at = async v => { const ms = T0 + v * K * 1000 - Date.now(); if (ms > 1) await sleep(ms) }
  const wait = async d => { S += d; await at(S) }
  const mlog = [], clicks = []
  let cx = startPt.x, cy = startPt.y
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
  async function glide(x, y, dur, {arc = 1} = {}) {
    await at(S); const x0 = cx, y0 = cy, dx = x - x0, dy = y - y0, d = Math.hypot(dx, dy) || 1, nx = -dy / d, ny = dx / d
    const bow = Math.min(40, d * .08) * arc, s0 = vt()
    for (;;) {
      const u = Math.min(1, (vt() - s0) / dur), e = ease(u), k = Math.sin(Math.PI * e) * bow
      const px = x0 + dx * e + nx * k, py = y0 + dy * e + ny * k
      await p.mouse.move(px, py); mlog.push({t: Date.now() / 1000, x: px, y: py}); cx = px; cy = py
      if (u >= 1) break; await sleep(4)
    }
    cx = x; cy = y; S = Math.max(S, s0) + dur
  }
  const click = async (real = true) => { await at(S); if (real) await p.mouse.down(); clicks.push(+vt().toFixed(3)); mlog.push({t: Date.now() / 1000, x: cx, y: cy}); await wait(.09); if (real) await p.mouse.up() }
  const ctr = async loc => { const r = await loc.boundingBox(); if (!r) throw new Error('not visible'); return [r.x + r.width / 2, r.y + r.height / 2] }
  const clickOn = async (loc, {move = .6, rest = .14, real = true} = {}) => { const [x, y] = await ctr(loc); await glide(x, y, move); await wait(rest); await click(real) }
  // press on a point, drag through the given points (x, y, seconds), release
  const drag = async (from, pts, {rest = .1} = {}) => {
    await glide(from[0], from[1], .6); await wait(rest); await at(S); await p.mouse.down(); clicks.push(+vt().toFixed(3)); await wait(.1)
    for (const [x, y, d] of pts) { await glide(x, y, d, {arc: 0}); await wait(.08) }
    await p.mouse.up(); await wait(.1)
  }
  // wheel-scroll the settings list by dy px over dur seconds, with the cursor resting on it
  const scrollAside = async (dy, dur, sel = 'aside') => {
    const a = await p.locator(sel).first().boundingBox(); await glide(a.x + a.width * .5, a.y + a.height * .5, .35); await at(S)
    const s0 = vt(); let done = 0
    for (;;) { const u = Math.min(1, (vt() - s0) / dur), e = ease(u), want = dy * e; if (want !== done) { await p.mouse.wheel(0, want - done); done = want } if (u >= 1) break; await sleep(8) }
    S = Math.max(S, s0 + dur); await wait(.15)
  }
  const h = {p, scrollAside, wait, glide, click, clickOn, drag, ctr, vt, startPt, get S() { return S }}
  try {
    await wait(.15)
    await c.run(h)
  } catch (e) { await p.screenshot({path: path.join(dir, 'fail.png')}).catch(() => {}); throw e }
  await glide(startPt.x, startPt.y, .6); await wait(.2)
  if (S > c.dur + .3) console.warn(`[warn] ${c.id}: script took ${S.toFixed(2)} s, clip is ${c.dur} s`)
  await wait(Math.max(0, c.dur - S))
  await cdp.send('Page.stopScreencast'); await sleep(400)
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({frames, mlog, clicks, T0: T0 / 1000, startPt}))
  console.log(`[capture] ${c.id}: script ${S.toFixed(2)} s, clip ${c.dur} s, ${frames.length} source frames`)
  await ctx.close()
}

async function compose(list) {
  const server = Bun.serve({port: 5396, hostname: '127.0.0.1', fetch: r => {
    const u = new URL(r.url); if (u.pathname === '/x.html') return new Response('<body style="margin:0"><canvas id=cv></canvas>', {headers: {'content-type': 'text/html'}})
    const f = path.join(WORK, decodeURIComponent(u.pathname.slice(1))); return fs.existsSync(f) ? new Response(Bun.file(f)) : new Response('', {status: 404}) }})
  const b = await launch(); const pg = await b.newPage({viewport: {width: 700, height: 800}}); await pg.goto('http://127.0.0.1:5396/x.html')
  const render = args => pg.evaluate(async ([name, cu, clk, t, rect, ow, oh]) => {
    if (window.nm !== name) { const im = new Image(); im.src = '/' + name; await im.decode(); window.im = im; window.nm = name }
    const im = window.im, k = im.width / 1120, cv = document.getElementById('cv')
    if (cv.width !== ow) { cv.width = ow; cv.height = oh }
    const x = cv.getContext('2d'); x.imageSmoothingQuality = 'high'
    x.drawImage(im, rect.x * k, rect.y * k, rect.w * k, rect.h * k, 0, 0, ow, oh)
    const SC = ow / rect.w, px = (cu[0] - rect.x) * SC, py = (cu[1] - rect.y) * SC
    if (px > -20 && px < ow + 20 && py > -20 && py < oh + 20) {
      for (const c of clk) { const a = (t - c) / .6; if (a < 0 || a >= 1) continue; const e = 1 - Math.pow(1 - a, 3), r = (4 + 16 * e) * SC
        x.beginPath(); x.arc(px, py, r, 0, 7); x.fillStyle = `rgba(255,255,255,${.25 * (1 - a)})`; x.fill(); x.lineWidth = 2.4; x.strokeStyle = `rgba(255,255,255,${.9 * (1 - a)})`; x.stroke() }
      const u = Math.max(1.05, 26 * SC * 1.3 / 24); x.save(); x.translate(px, py); x.scale(u, u); x.translate(-4, -2.5)
      x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 3 * u; x.shadowOffsetY = 2 * u
      const pth = new Path2D('M4 2.5v17l4.6-4.2 3 6.6 3-1.4-3-6.4h6.2z'); x.fillStyle = '#fff'; x.fill(pth); x.shadowColor = 'transparent'
      x.lineJoin = 'round'; x.lineWidth = 1.6; x.strokeStyle = '#111'; x.stroke(pth); x.restore() }
    return cv.toDataURL('image/jpeg', .92).split(',')[1] }, args)
  for (const c of list) {
    const dir = path.join(WORK, c.id), m = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json')))
    const {frames, mlog, clicks, T0, startPt} = m, N = Math.round(c.dur * FPS)
    const ml = [{t: -1e9, x: startPt.x, y: startPt.y}, ...mlog.map(q => ({t: (q.t - T0) / K, x: q.x, y: q.y})), {t: 1e9, x: startPt.x, y: startPt.y}]
    const cur = []; { let j = 0; for (let i = 0; i < N; i++) { const t = i / FPS; while (ml[j + 1].t < t) j++; const a = ml[j], b2 = ml[j + 1], u = Math.min(1, Math.max(0, (t - a.t) / (b2.t - a.t))); cur.push([a.x + (b2.x - a.x) * u, a.y + (b2.y - a.y) * u]) } }
    const ft = frames.map(f => (f.t - T0) / K), pick = []; { let last = -1
      for (let i = 0; i < N; i++) { const t = i / FPS; let j = Math.max(last, 0); while (j + 1 < frames.length && ft[j + 1] <= t) j++
        if (j + 1 < frames.length && Math.abs(ft[j + 1] - t) < Math.abs(ft[j] - t)) j++
        pick.push(j); last = j } }
    for (const v of [DESK, c.phone]) {
      const od = path.join(dir, 'out' + v.suffix); fs.rmSync(od, {recursive: true, force: true}); fs.mkdirSync(od)
      for (let i = 0; i < N; i++) fs.writeFileSync(path.join(od, `${String(i).padStart(5, '0')}.jpg`), Buffer.from(await render([`${c.id}/frames/${frames[pick[i]].name}`, cur[i], clicks, i / FPS, v.rect, v.ow, v.oh]), 'base64'))
      const mp4 = path.join(OUT, c.id + v.suffix + '.mp4'); let crf = 24, size = 0
      for (; crf <= 38; crf += 2) {
        execSync(`ffmpeg -y -v error -framerate ${FPS} -i ${od}/%05d.jpg -vf "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p" -c:v libx264 -preset slow -crf ${crf} -r ${FPS} -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -movflags +faststart -an ${mp4}`)
        size = fs.statSync(mp4).size; if (size <= v.maxkb * 1000) break
      }
      const poster = path.join(OUT, c.id + v.suffix + '.jpg')
      execSync(`ffmpeg -y -v error -i ${od}/00000.jpg -q:v 6 ${poster}`)
      console.log(`[compose] ${c.id}${v.suffix}: ${N} frames, ${v.ow}x${v.oh}, crf ${crf}, ${(size / 1000).toFixed(0)} KB, poster ${(fs.statSync(poster).size / 1000).toFixed(0)} KB`)
    }
  }
  await b.close(); server.stop()
}

// Before/after still pair from the app's own compare view (see the header).
async function still(b) {
  const ctx = await b.newContext({viewport: {width: 1440, height: 900}, deviceScaleFactor: 1})
  const p = await ctx.newPage(); await p.goto(ORIGIN + '/app/?demo=1')
  await p.locator('[role=slider][aria-label=Playhead]').first().waitFor(); await p.waitForTimeout(1500)
  await seekZero(p); const ph = p.locator('[role=slider][aria-label=Playhead]').first()
  await ph.focus(); for (let i = 0; i < 26; i++) await p.keyboard.press('ArrowRight')   // park near the moon-and-path moment
  await p.waitForTimeout(800); await p.evaluate(() => document.activeElement?.blur()); await p.mouse.move(700, 880)
  const box = await p.locator('canvas').first().boundingBox()
  const clip = {x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height)}
  await p.screenshot({path: path.join(WORK, 'after.png'), clip}); await p.keyboard.down('o'); await p.waitForTimeout(700)
  await p.screenshot({path: path.join(WORK, 'before.png'), clip}); await p.keyboard.up('o')
  await ctx.close()
  for (const k of ['before', 'after']) execSync(`ffmpeg -y -v error -i ${path.join(WORK, k + '.png')} -q:v 4 ${path.join(OUT, k + '.jpg')}`)
  console.log(`[still] before.jpg / after.jpg ${clip.width}x${clip.height}`)
}

const b = await launch(); const done = []
if (doStill) { try { await still(b) } catch (e) { console.error('[FAILED] before-after:', e.message) } }
for (const c of todo) { try { await capture(b, c); done.push(c) } catch (e) { console.error(`[FAILED] ${c.id}: ${e.message}`) } }
await b.close()
if (done.length) await compose(done)
console.log('recorded', done.length, 'of', todo.length)
