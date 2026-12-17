// Animated HTML export: one self-contained file that plays the frames as real, selectable text in a <pre>.

import { buildHtml, type MarkupInput } from './exportMarkup'

export interface PlayerFrame {
  /** Inner HTML of the <pre>. */
  html: string
  delay: number
}

const OPEN = '<pre>\n'
const CLOSE = '</pre>'

/** The inside of the <pre> the single-frame HTML export would write: same runs, colours and escaping. */
export function frameHtml(input: MarkupInput): string {
  const doc = buildHtml(input)
  return doc.slice(doc.indexOf(OPEN) + OPEN.length, doc.lastIndexOf(CLOSE))
}

// shortcut: the player is 12 lines; a seek bar or speed control would need more
const PLAYER = `const f=JSON.parse(document.getElementById('d').textContent),p=document.getElementById('p')
let i=0,last=0,id=0
const show=n=>{i=n;p.innerHTML=f[n][0]}
const tick=now=>{
  if(now-last>=f[i][1]){last=now;show((i+1)%f.length)}
  id=requestAnimationFrame(tick)
}
show(0)
if(f.length>1&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
  id=requestAnimationFrame(tick)
  document.addEventListener('visibilitychange',()=>{
    cancelAnimationFrame(id)
    if(!document.hidden){last=performance.now();id=requestAnimationFrame(tick)}
  })
}`

/** `shell` is any frame's input: it only supplies the font, colours and background. Identical neighbouring frames are merged. */
export function buildPlayerHtml(frames: readonly PlayerFrame[], shell: MarkupInput): string {
  const merged: [string, number][] = []
  for (const f of frames) {
    const prev = merged[merged.length - 1]
    if (prev && prev[0] === f.html) prev[1] += f.delay
    else merged.push([f.html, f.delay])
  }
  // Data in a script block ends at "</script" and "<!--" can switch it to a state that swallows it: escape both (the art is user text).
  const data = JSON.stringify(merged).replace(/<(?=\/script|!--)/gi, '\\u003c')
  const doc = buildHtml(shell)
  const at = doc.indexOf(OPEN)
  // The data goes in through a function: a plain replacement string would read "$&" or "$'" in the art as patterns.
  return `${doc.slice(0, at)}<pre id="p"></pre>${doc.slice(doc.lastIndexOf(CLOSE) + CLOSE.length).replace('</body>', () => `<script type="application/json" id="d">${data}</script>\n<script>\n${PLAYER}\n</script>\n</body>`)}`
}
