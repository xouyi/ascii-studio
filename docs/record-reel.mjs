// Makes a 9:16 reel (1080x1920, H.264 + AAC, about 9 s) cut to a beat: the original picture, the same scene slammed through eight
// looks (one per beat, with a zoom punch, a flash and an RGB split on every cut), a sped-up run of the code panel building the
// picture, and an end card. The beat is synthesised by ffmpeg, so there is nothing to license; mute it and add your own if you like
// (cuts fall every BEAT frames at 30 fps: 14 frames = 128.6 BPM).
//
// The app is not filmed in real time: it is paused, and the preview canvas is saved for each look and, for the build, after each
// frame step (Right arrow), so every frame is exact.
//
// How to run (Bun only; needs ffmpeg and a Playwright Chromium in ~/.cache/ms-playwright):
//   1. mkdir WORK && cd WORK && bun add playwright-core && cp <repo>/docs/record-reel.mjs .
//   2. the app must be served: the dev server (http://127.0.0.1:5180) or a static build
//   3. WORK=$PWD ORIGIN=http://127.0.0.1:5180 OUT=/abs/path/reel.mp4 bun record-reel.mjs      (SKIP_CAPTURE=1 re-cuts the saved frames)
import {chromium} from 'playwright-core'
import fs from 'node:fs'; import path from 'node:path'; import {execFileSync, execSync} from 'node:child_process'

const WORK = process.env.WORK || '/tmp/reel-work', ORIGIN = process.env.ORIGIN || 'http://127.0.0.1:5180'
const OUT = process.env.OUT || path.join(WORK, 'reel.mp4')
const CHROME = process.env.CHROME || execSync('find ~/.cache/ms-playwright -path "*chromium-*" -name chrome -type f | head -1').toString().trim()
const FONT = process.env.FONT || execSync('fc-match -f %{file} "monospace:bold"').toString().trim()
const FPS = 30, BEAT = 14, W = 1080, H = 1920
// [preset card, the word slammed on its beat]
const LOOKS = [['Neon city', 'ASCII.'], ['Matrix rain', 'MATRIX'], ['Vaporwave', 'VAPORWAVE'], ['Thermal', 'THERMAL'], ['CRT green', 'CRT'], ['Game Boy', 'GAME BOY'], ['Gold foil', 'GOLD'], ['Anime ink', 'ANIME']]
const CAP = path.join(WORK, 'cap'), SEG = path.join(WORK, 'seg')
const pad = (i) => String(i).padStart(5, '0')

if (!process.env.SKIP_CAPTURE) {
  fs.rmSync(CAP, {recursive: true, force: true}); fs.mkdirSync(path.join(CAP, 'build'), {recursive: true})
  const b = await chromium.launch({executablePath: CHROME, args: ['--no-sandbox', '--hide-scrollbars']})
  // A very tall window: the 9:16 preview is then about as large as the output
  const p = await (await b.newContext({viewport: {width: 1700, height: 2300}, deviceScaleFactor: 1})).newPage()
  p.on('pageerror', (e) => { throw e })
  await p.goto(ORIGIN + '/app/?demo=1'); await p.waitForSelector('canvas'); await p.waitForTimeout(1500)
  const big = '[...document.querySelectorAll("canvas")].filter((c) => c.getClientRects().length && getComputedStyle(c).visibility !== "hidden").sort((a, c) => c.width * c.height - a.width * a.height)[0]'
  // Always the canvas on screen now (the preview's canvas can be replaced when its options change). The original picture is
  // captured last, on the other canvas that holding O brings up, so the two are never mixed up.
  const png = (url) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
  const save = async (file) => fs.writeFileSync(file, png(await p.evaluate(`(${big}).toDataURL('image/png')`)))
  const saveOriginal = async (file) => {
    await p.evaluate(`(${big}).dataset.reel = 'ascii'`)
    await p.keyboard.down('o'); await p.waitForTimeout(600)
    fs.writeFileSync(file, png(await p.evaluate(`(${big.replace('.filter((c) =>', '.filter((c) => c.dataset.reel !== "ascii" &&')}).toDataURL('image/png')`)))
    await p.keyboard.up('o')
  }
  const blur = () => p.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : 0))
  const home = async () => { await p.locator('[role=slider][aria-label=Playhead]').first().focus(); await p.keyboard.press('Home'); await blur(); await p.waitForTimeout(250) }
  const step = async (n, wait = 25) => { for (let i = 0; i < n; i++) { await p.keyboard.press('ArrowRight'); await p.waitForTimeout(wait) } }

  await p.getByRole('tab', {name: 'Export'}).click()
  await p.getByRole('combobox', {name: 'Size'}).click(); await p.getByRole('option', {name: /Story \/ Reel/}).click()
  const playing = () => p.evaluate(() => [...document.querySelectorAll('button')].some((x) => /^Pause/.test(x.getAttribute('aria-label') || x.textContent.trim())))
  if (await playing()) await p.getByRole('button', {name: /^Pause/}).first().click()
  await p.waitForTimeout(300)
  if (await playing()) throw new Error('the clip is still playing')

  // One still of every look at the same moment of the scene
  await home(); await step(110); await p.waitForTimeout(400)
  await p.getByRole('tab', {name: 'Presets'}).click()
  for (const [i, [look]] of LOOKS.entries()) {
    await p.locator('aside').getByText(look, {exact: true}).click(); await blur(); await p.waitForTimeout(700)
    await save(path.join(CAP, `look${i}.png`))
  }

  // The build: the code panel typing while the picture fills in, frame by frame
  await p.locator('aside').getByText(LOOKS[0][0], {exact: true}).click()
  await p.getByRole('tab', {name: 'Export'}).click()
  await p.getByRole('switch', {name: 'Code panel'}).click()
  await p.getByRole('button', {name: 'Use a sample'}).click(); await p.getByRole('menuitem', {name: 'Landscape'}).click()
  await p.getByRole('combobox', {name: 'Theme'}).click(); await p.getByRole('option', {name: 'Dracula', exact: true}).click()
  await p.waitForTimeout(800) // the select takes the focus back a moment after it closes, and would swallow the arrow keys
  await blur(); await home(); await p.waitForTimeout(400)
  const total = await p.evaluate(() => { const m = document.body.innerText.match(/\/\s*(\d+):(\d+)\.(\d)/); return m ? +m[1] * 60 + +m[2] + +m[3] / 10 : 0 })
  if (!(total > 0)) throw new Error('no timeline length found')
  const n = Math.round(total * FPS)
  for (let i = 0; i < n; i++) { await save(path.join(CAP, 'build', `f${pad(i)}.png`)); await step(1, 100) }
  // The original picture (hold O) comes last
  await home(); await step(110); await p.waitForTimeout(300)
  await saveOriginal(path.join(CAP, 'original.png'))
  await b.close()
  console.log(`captured ${LOOKS.length} looks, the original and ${n} build frames`)
}

// ---- the cut. Every segment is rendered on its own (same size, rate and codec), then joined, then the beat goes under it.
fs.rmSync(SEG, {recursive: true, force: true}); fs.mkdirSync(SEG, {recursive: true})
const ff = (args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], {stdio: 'inherit'})
const enc = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-r', String(FPS)]
const fit = `scale=${W}:${H}:flags=lanczos:force_original_aspect_ratio=increase,crop=${W}:${H}`
let texts = 0
/** A drawtext filter; the text comes from a file, so nothing in it needs escaping. */
function word(text, size, y, color = 'white', when = '') {
  const file = path.join(SEG, `t${texts++}.txt`); fs.writeFileSync(file, text)
  return `drawtext=fontfile=${FONT}:textfile=${file}:fontsize=${size}:fontcolor=${color}:line_spacing=18:borderw=${Math.round(size / 13)}:bordercolor=black:shadowcolor=black@0.6:shadowx=6:shadowy=8:x=(w-text_w)/2:y=${y}${when ? `:enable='${when}'` : ''}`
}
/** A zoom from `from` to 1 over the first `over` frames of `frames`; the picture is doubled first so the zoom does not shimmer. */
const punch = (frames, from, over) => `scale=${W * 2}:${H * 2}:flags=bicubic,zoompan=z='${from}+(1-${from})*min(1,pow(on/${over},0.6))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS}`
// The hit on a cut: two bright frames and three frames of colour split
const hit = `eq=eval=frame:brightness='if(lt(n,2),0.30,0)',rgbashift=rh=-16:bh=16:enable='lt(n,3)'`
const segs = []
const seg = (name, args) => { const out = path.join(SEG, name + '.mp4'); ff([...args, ...enc, out]); segs.push(out) }

// 1. the hook: the picture as it was, two beats, slowly pushing in
seg('a-hook', ['-i', path.join(CAP, 'original.png'), '-vf', [fit, word('YOUR\nPHOTO', 190, '(h-text_h)/2'), `scale=${W * 2}:${H * 2}:flags=bicubic,zoompan=z='1+0.10*on/${BEAT * 2}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${BEAT * 2}:s=${W}x${H}:fps=${FPS}`].join(',')])
// 2. one look per beat
LOOKS.forEach(([, text], i) => seg(`b-look${i}`, ['-i', path.join(CAP, `look${i}.png`), '-vf', [fit, word(text, text.length > 7 ? 150 : 200, 'h*0.40', i === 0 ? '#ffe600' : 'white'), punch(BEAT, 1.32, 7), hit].join(',')]))
// 3. the build, six beats: every frame of it, about three times as fast
const build = fs.readdirSync(path.join(CAP, 'build')).sort(), B = BEAT * 6, SP = path.join(SEG, 'sp')
fs.mkdirSync(SP)
for (let i = 0; i < B; i++) fs.symlinkSync(path.join(CAP, 'build', build[Math.round((i * (build.length - 1)) / (B - 1))]), path.join(SP, `g${pad(i)}.png`))
seg('c-build', ['-framerate', String(FPS), '-i', path.join(SP, 'g%05d.png'), '-vf', [fit, word('OR CODE IT\nLIVE', 130, 'h*0.16', '#ffe600', `lt(n,${BEAT * 4})`), hit].join(',')])
// 4. the end card, four beats, on the finished picture
seg('d-end', ['-i', path.join(CAP, 'build', build.at(-1)), '-vf', [fit, 'eq=brightness=-0.42:saturation=0.7', word('ASCII\nSTUDIO', 210, 'h*0.30', '#ffe600'), word('free  ·  no upload', 62, 'h*0.56'), word('ascii.xouyi.dev', 78, 'h*0.62'), punch(BEAT * 4, 1.25, 8), hit].join(',')])

const list = path.join(SEG, 'list.txt'); fs.writeFileSync(list, segs.map((s) => `file '${s}'`).join('\n'))
const silent = path.join(SEG, 'silent.mp4'); ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', silent])
const frames = BEAT * (2 + LOOKS.length + 6 + 4), D = frames / FPS, b = BEAT / FPS
// The beat: a kick on every beat, a hat between them, a bass that ducks under the kick and a minor arpeggio in eighths; it rests on
// the hook (a noise riser there) and comes in with the first look
const tb = `mod(t,${b})`, k = `mod(floor(t/${b / 2}),4)`, note = `if(eq(${k},0),0,if(eq(${k},1),3,if(eq(${k},2),7,10)))`
const on = `gte(t,${2 * b})`
const kick = `0.9*sin(2*PI*(46*${tb}+7*(1-exp(-28*${tb}))))*exp(-6.5*${tb})`
const hat = `0.16*(random(0)*2-1)*exp(-55*mod(t+${b / 2},${b}))`
const bass = `0.22*sin(2*PI*55*t)*min(1,${tb}*9)`
const arp = `0.10*(2*gt(sin(2*PI*220*pow(2,${note}/12)*t),0)-1)*exp(-9*mod(t,${b / 2}))`
const riser = `0.18*(random(1)*2-1)*pow(t/${2 * b},3)*lt(t,${2 * b})`
ff(['-i', silent, '-f', 'lavfi', '-i', `aevalsrc='${riser}+${on}*(${kick}+${hat}+${bass}+${arp})':s=44100:d=${D}`,
  '-af', `afade=t=out:st=${(D - 0.35).toFixed(2)}:d=0.35,alimiter=limit=0.9`, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', OUT])
console.log(`wrote ${OUT}: ${frames} frames, ${D.toFixed(2)} s, a cut every ${BEAT} frames`)
