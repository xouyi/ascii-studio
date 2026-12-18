// Records a 9:16 reel (1080x1920, H.264, silent): the demo scene built by the code panel, opening on the finished picture with a hook line, then the build from nothing, then an end card.
// Unlike the other record-*.mjs it does not film the window in real time: the app is paused and stepped one frame at a time
// (Right arrow = next frame) and the preview canvas is saved after each step, so every frame is exact and nothing can stutter.
//
// How to run (Bun only; needs ffmpeg and a Playwright Chromium in ~/.cache/ms-playwright):
//   1. mkdir WORK && cd WORK && bun add playwright-core && cp <repo>/docs/record-reel.mjs .
//   2. the app must be served: the dev server (http://127.0.0.1:5180) or a static build
//   3. WORK=$PWD ORIGIN=http://127.0.0.1:5180 OUT=/abs/path/reel.mp4 bun record-reel.mjs
//      LOOK, SAMPLE, THEME, HOOK and END (env) change the preset, the code sample, the editor theme and the two texts.
import {chromium} from 'playwright-core'
import fs from 'node:fs'; import path from 'node:path'; import {execSync} from 'node:child_process'

const WORK = process.env.WORK || '/tmp/reel-work', ORIGIN = process.env.ORIGIN || 'http://127.0.0.1:5180'
const OUT = process.env.OUT || path.join(WORK, 'reel.mp4')
const CHROME = process.env.CHROME || execSync('find ~/.cache/ms-playwright -path "*chromium-*" -name chrome -type f | head -1').toString().trim()
const LOOK = process.env.LOOK || 'Neon city', SAMPLE = process.env.SAMPLE || 'Landscape', THEME = process.env.THEME || 'Tokyo Night'
const HOOK = process.env.HOOK || 'this picture\nis being coded', END = process.env.END || 'ASCII Studio\nascii.xouyi.dev'
const FONT = process.env.FONT || execSync('fc-match -f %{file} "monospace:bold"').toString().trim()
const FPS = 30, FR = path.join(WORK, 'frames')
fs.rmSync(FR, {recursive: true, force: true}); fs.mkdirSync(FR, {recursive: true})

const b = await chromium.launch({executablePath: CHROME, args: ['--no-sandbox', '--hide-scrollbars']})
// A very tall window: the 9:16 preview is then about as large as the 1080x1920 output
const p = await (await b.newContext({viewport: {width: 1700, height: 2300}, deviceScaleFactor: 1})).newPage()
p.on('pageerror', (e) => { throw e })
await p.goto(ORIGIN + '/app/?demo=1'); await p.waitForSelector('canvas'); await p.waitForTimeout(1500)

await p.locator('aside').getByText(LOOK, {exact: true}).click()
await p.getByRole('tab', {name: 'Export'}).click()
await p.getByRole('combobox', {name: 'Size'}).click(); await p.getByRole('option', {name: /Story \/ Reel/}).click()
await p.getByRole('switch', {name: 'Code panel'}).click()
await p.getByRole('button', {name: 'Use a sample'}).click(); await p.getByRole('menuitem', {name: SAMPLE}).click()
await p.getByRole('combobox', {name: 'Theme'}).click(); await p.getByRole('option', {name: THEME, exact: true}).click()
const playing = () => p.evaluate(() => [...document.querySelectorAll('button')].some((x) => /^Pause/.test(x.getAttribute('aria-label') || x.textContent.trim())))
if (await playing()) await p.getByRole('button', {name: /^Pause/}).first().click()
await p.waitForTimeout(300)
if (await playing()) throw new Error('the clip is still playing')

// Keyboard steps go to the app, not to a field
await p.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : 0))
const total = await p.evaluate(() => { const m = document.body.innerText.match(/\/\s*(\d+):(\d+)\.(\d)/); return m ? +m[1] * 60 + +m[2] + +m[3] / 10 : 0 })
if (!(total > 0)) throw new Error('no timeline length found')
const grab = () => p.evaluate(() => [...document.querySelectorAll('canvas')].sort((a, c) => c.width * c.height - a.width * a.height)[0].toDataURL('image/png'))
// Home is a key of the timeline's playhead; the frame steps are global keys
await p.locator('[role=slider][aria-label=Playhead]').first().focus(); await p.keyboard.press('Home'); await p.waitForTimeout(500)
await p.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : 0))
const n = Math.round(total * FPS)
let size = ''
for (let i = 0; i < n; i++) {
  const url = await grab()
  fs.writeFileSync(path.join(FR, `f${String(i).padStart(5, '0')}.png`), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'))
  if (i === 0) size = await p.evaluate(() => { const c = [...document.querySelectorAll('canvas')].sort((a, d) => d.width * d.height - a.width * a.height)[0]; return `${c.width}x${c.height}` })
  await p.keyboard.press('ArrowRight'); await p.waitForTimeout(110)
}
await b.close()
console.log(`${n} frames of ${size}, ${total}s`)

// The reel opens on the finished picture (the hook), then shows it being built from nothing
const INTRO = Math.round(1.4 * FPS), SEQ = path.join(WORK, 'seq')
fs.rmSync(SEQ, {recursive: true, force: true}); fs.mkdirSync(SEQ, {recursive: true})
const frame = (i) => path.join(FR, `f${String(i).padStart(5, '0')}.png`)
for (let i = 0; i < INTRO + n; i++) fs.symlinkSync(frame(i < INTRO ? n - 1 : i - INTRO), path.join(SEQ, `g${String(i).padStart(5, '0')}.png`))

// ffmpeg's drawtext reads its text from files, so quotes and colons in the texts need no escaping
const hookFile = path.join(WORK, 'hook.txt'), endFile = path.join(WORK, 'end.txt')
fs.writeFileSync(hookFile, HOOK); fs.writeFileSync(endFile, END)
const HOLD = 1.6, D = (INTRO + n) / FPS
const text = (file, size, y, on) => `drawtext=fontfile=${FONT}:textfile=${file}:fontsize=${size}:fontcolor=white:line_spacing=14:x=(w-text_w)/2:y=${y}:box=1:boxcolor=black@0.62:boxborderw=26:enable='${on}'`
const vf = [
  'scale=1080:1920:flags=lanczos:force_original_aspect_ratio=increase', 'crop=1080:1920', `tpad=stop_mode=clone:stop_duration=${HOLD}`,
  text(hookFile, 68, 'h*0.22', `lt(t,${(INTRO / FPS + 1.6).toFixed(2)})`),
  `drawbox=x=0:y=0:w=iw:h=ih:color=black@0.72:t=fill:enable='gte(t,${D + 0.25})'`,
  text(endFile, 84, '(h-text_h)/2', `gte(t,${D + 0.25})`),
  'format=yuv420p',
].join(',')
execSync(`ffmpeg -y -loglevel error -framerate ${FPS} -i ${path.join(SEQ, 'g%05d.png')} -vf "${vf}" -c:v libx264 -preset slow -crf 17 -movflags +faststart -r ${FPS} "${OUT}"`, {stdio: 'inherit'})
console.log('wrote', OUT)
