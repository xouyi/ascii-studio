// Records the Look tab's "!" hint clips: public/hints/<key>.mp4 (560x700, 30 fps, H.264, no audio) + <key>.jpg (poster = first frame).
// Each clip shows one setting being changed (a gliding cursor drives the real app) and put back, so it loops.
// Built from docs/record-demo.mjs: same time warp, logged pointer path, cursor and ripple drawn afterwards in a compose step.
//
// How to run (Bun only; needs ffmpeg and a Playwright Chromium in ~/.cache/ms-playwright):
//   1. mkdir WORK && cd WORK && bun add playwright-core && cp <repo>/docs/record-hints.mjs .
//   2. bun run build, then serve dist on a free local port:  (cd dist && python3 -m http.server 5311 --bind 127.0.0.1)
//      stop it later with: pkill -f "http.serve[r] 5311"
//   3. WORK=$PWD SITE=http://127.0.0.1:5311/app/?demo=1 OUT=/abs/path/public/hints bun record-hints.mjs          # every clip
//      ONLY=glow            re-records one key (comma-separated list works too)
//      (OUT defaults to ../public/hints next to this file; WORK defaults to /tmp/hints-work; K, FPS, MAXKB can be overridden)
//
// Framing: the app runs in a narrow viewport (preview above the settings). Each frame is two crops of the page stacked:
// the preview on top and the control (scrolled into view, its section open) below, so both stay readable at 280 px wide.
// The demo scene is paused at a fixed moment, so only the setting being demonstrated changes the picture and the clip loops exactly.
// Tooltips and the hint cards themselves are hidden by a style tag; app code is not touched.
import {chromium} from 'playwright-core'
import fs from 'node:fs'; import path from 'node:path'; import {execSync} from 'node:child_process'

const WORK = process.env.WORK || '/tmp/hints-work', SITE = process.env.SITE || 'http://127.0.0.1:5311/app/?demo=1'
const OUT = process.env.OUT || path.resolve(import.meta.dir, '../public/hints')
const CHROME = process.env.CHROME || execSync('find ~/.cache/ms-playwright -path "*chromium-*" -name chrome -type f | head -1').toString().trim()
const VW = 420, VH = 1000, DSF = +(process.env.DSF || 1.5), K = +(process.env.K || 2), FPS = +(process.env.FPS || 30), MAXKB = +(process.env.MAXKB || 250)
const OW = 560, OH = 700, SC = OW / VW                 // output size; css px -> output px
const PH = 240, BH = OH / SC - PH                      // css height of the preview crop and of the control crop (240 + 285 = 525)
const START = {x: 385, y: 0}                           // pointer rest position (y is set per clip, inside the control crop)
const PLAY_X = 145, PLAY_Y = 441                       // a click on the playhead track here parks the scene near 0:02.6 (moon and road in view)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launch = () => chromium.launch({executablePath: CHROME, args: ['--no-sandbox', '--hide-scrollbars']})

// Page time warp (see record-demo.mjs): the page runs at 1/K speed so the screencast gets enough frames per video second.
const warp = `(()=>{const K=${K};const rp=performance.now.bind(performance),rd=Date.now.bind(Date),d0=rd();
performance.now=()=>rp()/K;const RD=Date;Date.now=()=>d0+(rd()-d0)/K;
class WD extends RD{constructor(...a){if(a.length)super(...a);else super(Date.now())}}WD.now=Date.now;window.Date=WD;
const st=window.setTimeout.bind(window),si=window.setInterval.bind(window);
window.setTimeout=(f,ms,...a)=>st(f,(ms||0)*K,...a);window.setInterval=(f,ms,...a)=>si(f,(ms||0)*K,...a);})();`

// ---- the table: one line per clip. kind: slider | switch | select | radio | color | text.
// label: the visible label (labels: several rows shown together). pre: unrecorded setup steps run before the clip:
//   ['radio', name] ['select', label, option] ['switch', label].
// to: slider values / select options / radio names / colours / typed texts, visited in order; the start value is visited last.
const CLIPS = [
  {key: 'cols', section: 'Characters', kind: 'slider', label: 'Columns', to: [60, 220]},
  {key: 'charset', section: 'Characters', kind: 'select', label: 'Character set', to: ['Blocks', 'Binary']},
  {key: 'customChars', section: 'Characters', kind: 'text', label: 'Custom characters', pre: [['select', 'Character set', 'Custom text']], to: [' -=+#%', ' .oO@']},
  {key: 'fontId', section: 'Characters', kind: 'select', label: 'Font', to: ['Courier', 'Consolas / Menlo']},
  {key: 'bold', section: 'Characters', kind: 'switch', label: 'Bold'},
  {key: 'colorMode', section: 'Colour', kind: 'radio', label: 'Colour mode', to: ['Mono', 'Palette']},
  {key: 'vivid', section: 'Colour', kind: 'slider', label: 'Vividness', to: [0, 100]},
  {key: 'minBrightness', section: 'Colour', kind: 'slider', label: 'Minimum brightness', to: [0, 75]},
  {key: 'monoColor', section: 'Colour', kind: 'color', label: 'Text colour', pre: [['radio', 'Mono']], to: ['#ff7a45', '#6dffa0']},
  {key: 'paletteId', section: 'Colour', kind: 'select', label: 'Palette', pre: [['radio', 'Palette']], to: ['Warm amber', 'Matrix green']},
  {key: 'paletteColors', section: 'Colour', kind: 'color', labels: ['Dark', 'Middle', 'Light'], pre: [['radio', 'Palette'], ['select', 'Palette', 'Custom']], to: ['#0b3d2e', '#2fb8ff', '#fff2a8'], dur: 6.5},
  {key: 'bgColor', section: 'Colour', kind: 'color', label: 'Background', to: ['#3a0d4d', '#0d4a3a']},
  {key: 'transparentBg', section: 'Colour', kind: 'switch', label: 'Transparent background'},
  {key: 'invert', section: 'Colour', kind: 'switch', label: 'Invert'},
  {key: 'brightness', section: 'Tone', kind: 'slider', label: 'Brightness', to: [70, -70]},
  {key: 'contrast', section: 'Tone', kind: 'slider', label: 'Contrast', to: [80, -70]},
  {key: 'gamma', section: 'Tone', kind: 'slider', label: 'Gamma', to: [2.4, 0.5]},
  {key: 'saturation', section: 'Tone', kind: 'slider', label: 'Saturation', to: [0, 290]},
  {key: 'edgeMode', section: 'Detail', kind: 'select', label: 'Outlines', to: ['Edges over shading', 'Edges only']},
  {key: 'edgeStrength', section: 'Detail', kind: 'slider', label: 'Edge strength', pre: [['select', 'Outlines', 'Edges over shading']], to: [100, 10]},
  {key: 'dither', section: 'Detail', kind: 'select', label: 'Dithering', to: ['Floyd-Steinberg', 'Ordered (Bayer)']},
  {key: 'glow', section: 'Glow', kind: 'slider', label: 'Glow', to: [100, 0]},
  {key: 'glowSpread', section: 'Glow', kind: 'slider', label: 'Spread', to: [100]},
  {key: 'hue', section: 'Effects', kind: 'slider', label: 'Hue shift', to: [120, 240]},
  {key: 'rgbSplit', section: 'Effects', kind: 'slider', label: 'RGB split', to: [100]},
  {key: 'grain', section: 'Finish', kind: 'slider', label: 'Grain', to: [100]},
  {key: 'vignette', section: 'Finish', kind: 'slider', label: 'Vignette', to: [100]},
  {key: 'scanlines', section: 'Finish', kind: 'slider', label: 'Scanlines', to: [100]},
  {key: 'paper', section: 'Finish', kind: 'slider', label: 'Paper', to: [100]},
  {key: 'dust', section: 'Finish', kind: 'slider', label: 'Dust and scratches', to: [100]},
  {key: 'age', section: 'Finish', kind: 'slider', label: 'Age', to: [100]},
  {key: 'lightLeak', section: 'Finish', kind: 'slider', label: 'Light leak', to: [100]},
]

const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null
const todo = CLIPS.filter(c => !ONLY || ONLY.includes(c.key))
if (!todo.length) throw new Error('no clip matches ONLY=' + process.env.ONLY)
fs.mkdirSync(OUT, {recursive: true})
const CTRL = {slider: '[role=slider]', switch: '[role=switch]', select: '[role=combobox]', radio: '[role=radiogroup]', color: 'input[type=color]', text: 'input:not([type=color])'}

// ---- capture one clip -> WORK/<key>/{frames,meta.json}
async function capture(b, c) {
  const dir = path.join(WORK, c.key), FR = path.join(dir, 'frames')
  fs.rmSync(dir, {recursive: true, force: true}); fs.mkdirSync(FR, {recursive: true})
  const ctx = await b.newContext({viewport: {width: VW, height: VH}, deviceScaleFactor: DSF})
  await ctx.addInitScript(warp)
  const p = await ctx.newPage()
  const cdp = await ctx.newCDPSession(p)
  await cdp.send('Animation.enable'); await cdp.send('Animation.setPlaybackRate', {playbackRate: 1 / K})
  await p.goto(SITE)
  const playhead = p.locator('[role=slider][aria-label=Playhead]'); await playhead.waitFor(); await p.waitForTimeout(1500 * Math.min(K, 3))
  // unrecorded setup: park the scene, open the Look tab (sections start open), do the pre steps
  await p.evaluate(() => document.querySelector('button[aria-label=Pause],button[aria-label=Play]').click()); await p.waitForTimeout(200 * K)
  await p.mouse.click(PLAY_X, PLAY_Y); await p.waitForTimeout(300 * K)
  const ph = +await playhead.getAttribute('aria-valuenow'); if (ph < 1 || ph > 4) throw new Error('scene not parked: ' + ph)
  await p.getByRole('tab', {name: 'Look'}).click(); await p.waitForTimeout(300 * K)
  const aside = p.locator('aside')
  const rowOf = async (label, kind) => {
    const ok = await p.evaluate(([label, kind, sel]) => {
      document.querySelectorAll('[data-rec-row]').forEach(e => e.removeAttribute('data-rec-row'))
      const cands = [...document.querySelectorAll('aside span, aside label')].filter(e => !e.children.length && e.textContent.trim() === label)
      for (const el of cands) {
        let r = el.parentElement
        while (r && r.tagName !== 'ASIDE' && r.querySelectorAll(sel).length !== 1) r = r.parentElement
        if (!r || r.tagName === 'ASIDE') continue
        if (kind !== 'radio' && (r.getBoundingClientRect().height > 130 || r.querySelector('[role=radiogroup]'))) continue
        r.setAttribute('data-rec-row', '1'); return true
      }
      return false }, [label, kind, CTRL[kind]])
    if (!ok) throw new Error(`${c.key}: no ${kind} row labelled "${label}"`)
    return p.locator('[data-rec-row]')
  }
  const pickOption = async (label, opt) => { // real click, unrecorded
    const row = await rowOf(label, 'select'); await row.locator('[role=combobox]').click(); await p.getByRole('option', {name: opt, exact: true}).click(); await p.waitForTimeout(250 * K)
  }
  for (const [what, a, b2] of c.pre || []) {
    if (what === 'radio') { await p.getByRole('radio', {name: a, exact: true}).click(); await p.waitForTimeout(250 * K) }
    if (what === 'select') await pickOption(a, b2)
    if (what === 'switch') { await (await rowOf(a, 'switch')).locator('[role=switch]').click(); await p.waitForTimeout(250 * K) }
  }
  // the control rows (several for paletteColors), scrolled to the top of the settings list
  const labels = c.labels || [c.label], rows = []
  for (const l of labels) { const r = await rowOf(l, c.kind); await r.evaluate(e => e.setAttribute('data-rec-keep', '1')); rows.push(r) }
  await p.evaluate(() => { document.querySelectorAll('[data-rec-keep]').forEach(e => e.setAttribute('data-rec-row', '1')) })
  const rowsLoc = p.locator('[data-rec-keep]')
  // scroll the row to just below the sticky header of the settings list (tabs and look chip)
  await rowsLoc.first().evaluate(e => { const a = e.closest('aside'); let sb = a.getBoundingClientRect().top
    for (const q of a.querySelectorAll('*')) if (getComputedStyle(q).position === 'sticky') sb = Math.max(sb, q.getBoundingClientRect().bottom)
    a.scrollTop += e.getBoundingClientRect().top - (sb + 12) })
  await p.waitForTimeout(250 * K)
  const aRect = await aside.boundingBox(), canvas = await p.locator('canvas').first().boundingBox()
  const rect = async () => { const rs = await rowsLoc.evaluateAll(es => es.map(e => { const r = e.getBoundingClientRect(); return [r.y, r.bottom] })); return {top: Math.min(...rs.map(r => r[0])), bottom: Math.max(...rs.map(r => r[1]))} }
  const rc = await rect()
  const py0 = Math.round(canvas.y - 8)                                          // preview crop top (css px)
  const lead = 20                                                                  // a little page above the control; lists open below it
  const y0 = Math.round(Math.max(aRect.y, Math.min(rc.top - lead, VH - BH)))     // control crop top
  if (rc.bottom > y0 + BH - 8) throw new Error(`${c.key}: control does not fit the crop (${rc.top}..${rc.bottom}, crop ${y0}..${y0 + BH})`)
  const startPt = {x: START.x, y: y0 + BH - 26}
  // safety net: no tooltips or hint cards in the clip, and the "!" buttons cannot be reached by the cursor
  await p.addStyleTag({content: '[data-reka-popper-content-wrapper]:has([role=tooltip]),[data-reka-popper-content-wrapper]:has([data-hint-card]){display:none!important}[data-hint-button]{pointer-events:none!important}'})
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
  await sleep(500 * K)
  const T0 = Date.now()
  const vt = () => (Date.now() - T0) / 1000 / K
  let S = 0
  const at = async v => { const ms = T0 + v * K * 1000 - Date.now(); if (ms > 1) await sleep(ms) }
  const wait = async d => { S += d; await at(S) }
  const mlog = [], clicks = [], notes = []
  let cx = startPt.x, cy = startPt.y
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
  async function glide(x, y, dur, {arc = 1} = {}) {
    await at(S); const x0 = cx, y0_ = cy, dx = x - x0, dy = y - y0_, d = Math.hypot(dx, dy) || 1, nx = -dy / d, ny = dx / d
    const bow = Math.min(40, d * .08) * arc, s0 = vt()
    for (;;) {
      const u = Math.min(1, (vt() - s0) / dur), e = ease(u), k = Math.sin(Math.PI * e) * bow
      const px = x0 + dx * e + nx * k, py = y0_ + dy * e + ny * k
      await p.mouse.move(px, py); mlog.push({t: Date.now() / 1000, x: px, y: py}); cx = px; cy = py
      if (u >= 1) break; await sleep(4)
    }
    cx = x; cy = y; S = Math.max(S, s0) + dur
  }
  const click = async (real = true) => { await at(S); if (real) await p.mouse.down(); clicks.push(+vt().toFixed(3)); mlog.push({t: Date.now() / 1000, x: cx, y: cy}); await wait(.09); if (real) await p.mouse.up() }
  const ctr = async loc => { const r = await loc.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2] }
  const clickOn = async (loc, {move = .6, rest = .14, real = true} = {}) => { const [x, y] = await ctr(loc); await glide(x, y, move); await wait(rest); await click(real) }
  const row = rowsLoc.first()

  try {
  await wait(.35)                                                  // first frame: setting at its start value, cursor at rest
  if (c.kind === 'slider') {
    const thumb = row.locator('[role=slider]'), root = await row.locator('[data-slot=slider]').boundingBox()
    const lo = +await thumb.getAttribute('aria-valuemin'), hi = +await thumb.getAttribute('aria-valuemax'), v0 = +await thumb.getAttribute('aria-valuenow')
    const vx = v => root.x + 10 + (v - lo) / (hi - lo) * (root.width - 20)
    const [tx, ty] = await ctr(thumb); await glide(tx, ty, .6); await wait(.1)
    await at(S); await p.mouse.down(); clicks.push(+vt().toFixed(3)); await wait(.1)
    for (const [i, v] of [...c.to, v0].entries()) {
      await glide(vx(v), ty, i === c.to.length ? .7 : .8, {arc: 0}); await wait(.05)
      const got = +await thumb.getAttribute('aria-valuenow'); notes.push(`${c.key} target ${v} got ${got}`)
      if (Math.abs(got - v) > (hi - lo) * .04) throw new Error(`${c.key}: slider wanted ${v}, got ${got}`)
      await wait(i === c.to.length ? .1 : .3)
    }
    await p.mouse.up(); await p.evaluate(() => document.activeElement?.blur()); await wait(.1)
  } else if (c.kind === 'switch') {
    const sw = row.locator('[role=switch]'), v0 = await sw.getAttribute('aria-checked')
    for (let i = 0; i < 2; i++) { await clickOn(sw, {move: i ? .5 : .7}); await wait(1) }
    if (await sw.getAttribute('aria-checked') !== v0) throw new Error(c.key + ': switch not restored')
    await p.evaluate(() => document.activeElement?.blur())
  } else if (c.kind === 'select') {
    const trig = row.locator('[role=combobox]'), v0 = (await trig.innerText()).trim()
    for (const opt of [...c.to, v0]) {
      await clickOn(trig, {move: .35, rest: .06}); await wait(.22)
      const o = p.getByRole('option', {name: opt, exact: true}); await clickOn(o, {move: .25, rest: .06}); await wait(.4)
    }
    if ((await trig.innerText()).trim() !== v0) throw new Error(c.key + ': select not restored')
    await p.evaluate(() => document.activeElement?.blur())
  } else if (c.kind === 'radio') {
    const cur = await row.locator('[role=radio][aria-checked=true]').evaluate(e => document.querySelector(`label[for="${e.id}"]`).textContent.trim())
    for (const name of [...c.to, cur]) { await clickOn(p.getByRole('radio', {name, exact: true}), {move: .55, rest: .1}); await wait(.85) }
    await p.evaluate(() => document.activeElement?.blur())
  } else if (c.kind === 'color') {
    for (const [i, l] of labels.entries()) {
      const inp = rowsLoc.nth(i).locator('input[type=color]'), v0 = await inp.inputValue()
      const set = v => inp.evaluate((e, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})) }, v)
      const vals = c.labels ? [c.to[i], v0] : [...c.to, v0]
      for (const [j, v] of vals.entries()) { await clickOn(inp, {move: j ? .35 : .65, rest: .1, real: false}); await set(v); await wait(c.labels ? .55 : .8) }
      if (await inp.inputValue() !== v0) throw new Error(c.key + ': colour not restored')
    }
  } else if (c.kind === 'text') {
    const inp = row.locator('input:not([type=color])'), v0 = await inp.inputValue()
    await clickOn(inp, {move: .6}); await wait(.2)
    for (const t of [...c.to.slice(0, -1), v0]) {
      await p.keyboard.press('Control+a'); await wait(.1)
      for (const ch of t) { await p.keyboard.type(ch); await wait(.11) }
      await wait(.7)
    }
    if (await inp.inputValue() !== v0) throw new Error(c.key + ': text not restored')
    await p.evaluate(() => document.activeElement?.blur())
  }
  } catch (e) { await p.screenshot({path: path.join(dir, 'fail.png')}).catch(() => {}); throw e }
  await glide(startPt.x, startPt.y, .7); await wait(.3)
  const DUR = Math.max(S, c.dur || 0)
  await wait(DUR - S)
  await cdp.send('Page.stopScreencast'); await sleep(400)
  const geo = {py0, y0, vw: VW, PH, BH, rc}
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({frames, mlog, clicks, T0: T0 / 1000, K, FPS, DUR, startPt, geo, notes}))
  console.log(`[capture] ${c.key}: ${DUR.toFixed(2)} s, ${frames.length} source frames (${(frames.length / DUR).toFixed(0)}/s), ${notes.join('; ')}`)
  await ctx.close()
}

// ---- compose all captured clips: crops + cursor -> jpeg sequence -> mp4 + poster
async function compose(keys) {
  const FRAMES_ROOT = WORK
  const server = Bun.serve({port: 5396, hostname: '127.0.0.1', fetch: r => {
    const u = new URL(r.url); if (u.pathname === '/x.html') return new Response(`<body style="margin:0"><canvas id=cv width=${OW} height=${OH}></canvas>`, {headers: {'content-type': 'text/html'}})
    const f = path.join(FRAMES_ROOT, decodeURIComponent(u.pathname.slice(1))); return fs.existsSync(f) ? new Response(Bun.file(f)) : new Response('', {status: 404}) }})
  const b = await launch(); const pg = await b.newPage({viewport: {width: OW, height: OH}}); await pg.goto('http://127.0.0.1:5396/x.html')
  const render = args => pg.evaluate(async ([name, cu, clk, t, g, OW, OH, SC]) => {
    if (window.nm !== name) { const im = new Image(); im.src = '/' + name; await im.decode(); window.im = im; window.nm = name }
    const im = window.im, k = im.width / g.vw, cv = document.getElementById('cv'), x = cv.getContext('2d')
    x.imageSmoothingQuality = 'high'
    x.drawImage(im, 0, g.py0 * k, g.vw * k, g.PH * k, 0, 0, OW, g.PH * SC)
    x.drawImage(im, 0, g.y0 * k, g.vw * k, g.BH * k, 0, g.PH * SC, OW, g.BH * SC)
    x.fillStyle = 'rgba(255,255,255,.14)'; x.fillRect(0, g.PH * SC - 1, OW, 2)
    // pointer position in the stacked frame (hidden when it is over neither crop)
    let px = cu[0] * SC, py = null
    if (cu[1] >= g.py0 && cu[1] <= g.py0 + g.PH) py = (cu[1] - g.py0) * SC
    else if (cu[1] >= g.y0 && cu[1] <= g.y0 + g.BH) py = g.PH * SC + (cu[1] - g.y0) * SC
    if (py !== null) {
      for (const c of clk) { const a = (t - c) / .6; if (a < 0 || a >= 1) continue; const e = 1 - Math.pow(1 - a, 3), r = (4 + 16 * e) * SC
        x.beginPath(); x.arc(px, py, r, 0, 7); x.fillStyle = `rgba(255,255,255,${.25 * (1 - a)})`; x.fill(); x.lineWidth = 2.4; x.strokeStyle = `rgba(255,255,255,${.9 * (1 - a)})`; x.stroke() }
      const u = 26 * SC * 1.3 / 24; x.save(); x.translate(px, py); x.scale(u, u); x.translate(-4, -2.5)   // arrow tip (4, 2.5) on the hotspot
      x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 3 * u; x.shadowOffsetY = 2 * u
      const pth = new Path2D('M4 2.5v17l4.6-4.2 3 6.6 3-1.4-3-6.4h6.2z'); x.fillStyle = '#fff'; x.fill(pth); x.shadowColor = 'transparent'
      x.lineJoin = 'round'; x.lineWidth = 1.6; x.strokeStyle = '#111'; x.stroke(pth); x.restore() }
    return cv.toDataURL('image/jpeg', .92).split(',')[1] }, args)
  for (const key of keys) {
    const dir = path.join(WORK, key), m = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json')))
    const {frames, mlog, clicks, T0, K, DUR, startPt, geo} = m, N = Math.round(DUR * FPS)
    const ml = [{t: -1e9, x: startPt.x, y: startPt.y}, ...mlog.map(q => ({t: (q.t - T0) / K, x: q.x, y: q.y})), {t: 1e9, x: startPt.x, y: startPt.y}]
    const cur = []; { let j = 0; for (let i = 0; i < N; i++) { const t = i / FPS; while (ml[j + 1].t < t) j++; const a = ml[j], b2 = ml[j + 1], u = Math.min(1, Math.max(0, (t - a.t) / (b2.t - a.t))); cur.push([a.x + (b2.x - a.x) * u, a.y + (b2.y - a.y) * u]) } }
    const ft = frames.map(f => (f.t - T0) / K), pick = []; { let last = -1
      for (let i = 0; i < N; i++) { const t = i / FPS; let j = Math.max(last, 0); while (j + 1 < frames.length && ft[j + 1] <= t) j++
        if (j + 1 < frames.length && Math.abs(ft[j + 1] - t) < Math.abs(ft[j] - t)) j++
        if (j <= last && last + 1 < frames.length && ft[last + 1] - t < 1.5 / FPS) j = last + 1
        pick.push(j); last = j } }
    let dup = 0; for (let i = 1; i < N; i++) if (pick[i] === pick[i - 1]) dup++
    const od = path.join(dir, 'out'); fs.rmSync(od, {recursive: true, force: true}); fs.mkdirSync(od)
    for (let i = 0; i < N; i++) fs.writeFileSync(path.join(od, `${String(i).padStart(5, '0')}.jpg`), Buffer.from(await render([`${key}/frames/${frames[pick[i]].name}`, cur[i], clicks, i / FPS, geo, OW, OH, SC]), 'base64'))
    const mp4 = path.join(OUT, key + '.mp4')
    let crf = 24, size = 0
    for (; crf <= 36; crf += 3) {
      execSync(`ffmpeg -y -v error -framerate ${FPS} -i ${od}/%05d.jpg -vf "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p" -c:v libx264 -preset slow -crf ${crf} -r ${FPS} -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -movflags +faststart -an ${mp4}`)
      size = fs.statSync(mp4).size; if (size <= MAXKB * 1000) break
    }
    execSync(`ffmpeg -y -v error -i ${od}/00000.jpg -q:v 7 ${path.join(OUT, key + '.jpg')}`)
    console.log(`[compose] ${key}: ${N} frames (${dup} repeated source), crf ${crf}, ${(size / 1000).toFixed(0)} KB, poster ${(fs.statSync(path.join(OUT, key + '.jpg')).size / 1000).toFixed(0)} KB`)
  }
  await b.close(); server.stop()
}

const b = await launch()
const done = []
for (const c of todo) {
  try { await capture(b, c); done.push(c.key) } catch (e) { console.error(`[FAILED] ${c.key}: ${e.message}`) }
}
await b.close()
if (done.length) await compose(done)
console.log('recorded', done.length, 'of', todo.length)
