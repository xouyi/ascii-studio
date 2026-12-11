<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElfButton, ElfConfigProvider, ElfTooltipProvider } from '@xouyi/elfui'
import { ArrowRight, AudioLines, Camera, Clapperboard, Download, Images, Layers, Lock, Palette, Play, Upload } from '@lucide/vue'
import AsciiField from './AsciiField.vue'
import CompareSlider from './CompareSlider.vue'
import DecodeText from './DecodeText.vue'
import { useReveal } from './useReveal'
import { putHandoff } from '../ascii/handoff'

const HEADLINE = 'Turn pictures, GIFs and videos into ASCII art'

// Plain URLs from public/demos, bound at runtime so the build does not need the files. Desktop clips are the whole app window
// (980x630); phones get a tighter 4:5 crop (<id>-m) that stays readable at 360 px wide. Recorded with docs/record-landing.mjs.
const CLIPS = [
  { id: 'looks', title: 'Looks', text: 'Switch presets and the whole scene changes.', open: '/app/?demo=1' },
  { id: 'timeline', title: 'Timeline', text: 'Scrub, trim and zoom on the timeline.', open: '/app/?demo=1' },
  { id: 'sequence', title: 'Sequence', text: 'Pictures with transitions and motion.', open: '/app/?demo=sequence' },
  { id: 'regions', title: 'Looks over time', text: 'Look regions change the look as it plays.', open: '/app/?demo=looks' },
  { id: 'export', title: 'Export', text: 'Pick a ready-made size and a format.', open: '/app/?demo=1' },
] as const
const COMPARE = { before: '/demos/before.jpg', after: '/demos/after.jpg', width: 926, height: 528 }
const PHONE_QUERY = '(max-width: 640px)'
const PICK_ACCEPT = 'image/*,video/*,.gif,.png,.jpg,.jpeg,.webp,.avif,.bmp,.mp4,.m4v,.webm,.mov,.ogv,.mkv'
// Same rule as the app (src/ascii/mediaFiles.ts), kept here so the landing bundle does not pull in app code.
const MEDIA_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|mp4|m4v|webm|mov|ogv|mkv)$/i
const isMedia = (f: File) => f.type.startsWith('image/') || f.type.startsWith('video/') || MEDIA_EXT.test(f.name)

// Chosen once at setup (client-only app) so the first paint already has the right aspect ratio.
const phoneMq = window.matchMedia(PHONE_QUERY)
const phone = ref(phoneMq.matches)
const onPhoneChange = (e: MediaQueryListEvent) => {
  phone.value = e.matches
}

const reduced = ref(false)
const featuresEl = ref<HTMLElement | null>(null)

// ---- demo gallery: one video element, tabs pick the clip; it plays only while on screen and selected.
const current = ref(0)
const clip = computed(() => CLIPS[current.value]!)
const videoSrc = computed(() => `/demos/${clip.value.id}${phone.value ? '-m' : ''}.mp4`)
const poster = computed(() => `/demos/${clip.value.id}${phone.value ? '-m' : ''}.jpg`)
const videoEl = ref<HTMLVideoElement | null>(null)
const frameEl = ref<HTMLElement | null>(null)
const onScreen = ref(false)
let frameIo: IntersectionObserver | null = null

function syncPlayback() {
  const v = videoEl.value
  if (!v || reduced.value) return
  if (onScreen.value) void v.play().catch(() => {})
  else v.pause()
}
async function select(i: number) {
  if (i === current.value) return
  current.value = i
  await nextTick()
  syncPlayback()
}
function tabKey(e: KeyboardEvent, i: number) {
  const n = CLIPS.length
  const to = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i + n - 1) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1
  if (to < 0) return
  e.preventDefault()
  void select(to)
  ;(document.getElementById(`tab-${CLIPS[to]!.id}`) as HTMLElement | null)?.focus()
}

// ---- real file drop: a file dropped anywhere, on the drop zone or picked with the button goes to the app via IndexedDB.
const dragging = ref(false)
const overZone = ref(false)
const busy = ref(false)
const notice = ref('')
const zoneEl = ref<HTMLElement | null>(null)
const picker = ref<HTMLInputElement | null>(null)
let depth = 0

const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')
function onDragEnter(e: DragEvent) {
  if (!hasFiles(e)) return
  depth++
  dragging.value = true
}
function onDragOver(e: DragEvent) {
  if (!hasFiles(e)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  overZone.value = !!zoneEl.value && e.target instanceof Node && zoneEl.value.contains(e.target)
}
function onDragLeave(e: DragEvent) {
  if (!hasFiles(e)) return
  depth = Math.max(0, depth - 1)
  if (depth === 0) {
    dragging.value = false
    overZone.value = false
  }
}
function onDrop(e: DragEvent) {
  if (!hasFiles(e)) return
  e.preventDefault()
  depth = 0
  dragging.value = false
  overZone.value = false
  void openFiles(Array.from(e.dataTransfer?.files ?? []))
}
function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  void openFiles(files)
}
async function openFiles(files: File[]) {
  if (busy.value) return
  const media = files.filter(isMedia)
  if (!media.length) {
    notice.value = 'That is not a picture, GIF or video.'
    return
  }
  notice.value = ''
  busy.value = true
  try {
    await putHandoff(media)
    location.href = '/app/?open=handoff'
  } catch {
    location.href = '/app/'
  }
}

onMounted(() => {
  reduced.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  phoneMq.addEventListener('change', onPhoneChange)
  if (frameEl.value && 'IntersectionObserver' in window) {
    frameIo = new IntersectionObserver(
      (entries) => {
        onScreen.value = entries.some((e) => e.isIntersecting)
        syncPlayback()
      },
      { threshold: 0.3 },
    )
    frameIo.observe(frameEl.value)
  }
  window.addEventListener('dragenter', onDragEnter)
  window.addEventListener('dragover', onDragOver)
  window.addEventListener('dragleave', onDragLeave)
  window.addEventListener('drop', onDrop)
  // Back/forward cache: coming back from the app must not show a stuck "opening" state.
  window.addEventListener('pageshow', () => (busy.value = false))
})
onBeforeUnmount(() => {
  phoneMq.removeEventListener('change', onPhoneChange)
  frameIo?.disconnect()
  window.removeEventListener('dragenter', onDragEnter)
  window.removeEventListener('dragover', onDragOver)
  window.removeEventListener('dragleave', onDragLeave)
  window.removeEventListener('drop', onDrop)
})
useReveal(featuresEl)

const features = [
  { icon: Palette, title: 'Colour, mono and palette', text: '26 built-in looks with glow, dithering and outlines. A ! card on each setting shows an example.' },
  { icon: Clapperboard, title: 'Timeline editor', text: 'Trim, split, loop, multi-select, snap, undo and redo, with keyboard shortcuts.' },
  { icon: Images, title: 'Picture sequences', text: 'Join pictures with transitions, zoom and pan, and cut on the beat.' },
  { icon: AudioLines, title: 'Sound and Audio FX', text: 'The look reacts to bass, mids, treble and beat, even the column density. 24 presets.' },
  { icon: Layers, title: 'Looks over time', text: 'Look regions on the timeline change the look as the video plays.' },
  { icon: Camera, title: 'Live camera', text: 'Point your webcam at the room and see it in ASCII.' },
  { icon: Download, title: 'Export and sizes', text: 'PNG, GIF, MP4, TXT, HTML and SVG, in ready-made sizes for Spotify, Discord, YouTube, Instagram, TikTok, X and Twitch.' },
  { icon: Lock, title: 'Private', text: 'Everything runs in your browser. Your files are never uploaded.' },
]

const ramps = [
  ['standard', ' .:-=+*#%@'],
  ['blocks', ' ░▒▓█'],
  ['dots', ' ⠁⠃⠇⡇⣇⣧⣷⣿'],
  ['binary', ' 01'],
  ['katakana', ' ・ｰｱｲｳｴｵｶｷｸ'],
  ['letters', ' .oO0@'],
] as const
</script>

<template>
  <ElfConfigProvider locale="en">
    <ElfTooltipProvider>
      <div class="field-wrap" aria-hidden="true"><AsciiField /></div>
      <div v-if="dragging" class="drop-veil" aria-hidden="true"><span>Drop to open in ASCII Studio</span></div>
      <div class="flex min-h-screen flex-col">
        <header class="sticky top-0 z-30 border-b border-border bg-background/90">
          <div class="pad-x mx-auto flex max-w-5xl items-center justify-between gap-3 py-2">
            <p class="flex items-baseline gap-2 text-sm font-semibold">
              <span class="font-mono text-primary" aria-hidden="true">&gt;_</span>
              ASCII Studio
              <span class="hidden text-sm font-normal text-muted-foreground sm:inline">made by xouyi</span>
            </p>
            <ElfButton as-child class="max-sm:h-11">
              <a href="/app/">Open the app</a>
            </ElfButton>
          </div>
        </header>

        <main class="pad-x mx-auto w-full max-w-5xl flex-1">
          <section class="hero relative isolate" aria-labelledby="hero-title">
            <div class="relative flex flex-col items-center gap-3 pt-10 pb-8 text-center sm:pt-10 sm:pb-7">
              <h1
                id="hero-title"
                :aria-label="HEADLINE"
                class="max-w-2xl text-[clamp(1.875rem,8.5vw,2.75rem)] leading-[1.1] font-bold tracking-tight text-balance"
              >
                <DecodeText :text="HEADLINE" />
              </h1>
              <p class="text-base text-muted-foreground">Runs entirely in your browser. Nothing is uploaded.</p>
              <div class="flex w-full max-w-xs flex-col gap-2 sm:w-auto sm:max-w-none sm:flex-row sm:justify-center">
                <ElfButton as-child class="h-11 sm:h-9">
                  <a href="/app/">Open the app <ArrowRight class="size-4" aria-hidden="true" /></a>
                </ElfButton>
                <ElfButton as-child variant="outline" class="h-11 sm:h-9">
                  <a href="/app/?demo=1"><Play class="size-4" aria-hidden="true" /> Try the demo</a>
                </ElfButton>
              </div>
            </div>
          </section>

          <section class="demo mx-auto" aria-labelledby="demo-title">
            <h2 id="demo-title" class="sr-only">Demos</h2>
            <div role="tablist" aria-label="Demo clips" class="tabs mb-2 flex gap-1.5 overflow-x-auto pb-1 sm:justify-center">
              <button
                v-for="(c, i) in CLIPS"
                :id="`tab-${c.id}`"
                :key="c.id"
                type="button"
                role="tab"
                class="chip"
                :aria-selected="i === current"
                :aria-controls="'demo-panel'"
                :tabindex="i === current ? 0 : -1"
                @click="select(i)"
                @keydown="tabKey($event, i)"
              >
                {{ c.title }}
              </button>
            </div>
            <div id="demo-panel" role="tabpanel" :aria-labelledby="`tab-${clip.id}`">
              <div ref="frameEl" class="overflow-hidden rounded-xl border border-border bg-card" :class="phone ? 'frame-m' : 'frame-d'">
                <video
                  ref="videoEl"
                  :key="phone ? 'm' : 'd'"
                  class="block h-auto w-full"
                  :width="phone ? 576 : 980"
                  :height="phone ? 720 : 630"
                  :src="videoSrc"
                  :poster="poster"
                  :controls="reduced"
                  muted
                  loop
                  playsinline
                  preload="none"
                  :aria-label="`${clip.title}: ${clip.text}`"
                ></video>
              </div>
              <div class="mt-2 flex items-center justify-between gap-3 px-1">
                <p class="min-w-0 text-sm text-muted-foreground"><span class="font-semibold text-foreground">{{ clip.title }}</span> &middot; {{ clip.text }}</p>
                <a :href="clip.open" class="open-link shrink-0 text-sm font-medium text-primary">Open in the app <ArrowRight class="inline size-3.5" aria-hidden="true" /></a>
              </div>
            </div>
          </section>

          <section class="mx-auto mt-12 max-w-3xl" aria-labelledby="cmp-title">
            <div class="mb-2 flex items-baseline justify-between gap-3">
              <h2 id="cmp-title" class="text-xl font-semibold">Before and after</h2>
              <p class="text-sm text-muted-foreground">Drag the divider.</p>
            </div>
            <CompareSlider v-bind="COMPARE" />
          </section>

          <div class="ticker mt-10 bg-background/70" aria-hidden="true">
            <div class="ticker-track">
              <template v-for="n in 2" :key="n">
                <span v-for="[name, chars] in ramps" :key="name + n" class="ticker-item">
                  <span class="text-primary">{{ name }}</span> <span class="ticker-chars">{{ chars }}</span>
                </span>
              </template>
            </div>
          </div>

          <section class="py-12" aria-labelledby="features-title">
            <h2 id="features-title" class="sr-only">Features</h2>
            <ul ref="featuresEl" class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <li
                v-for="(f, i) in features"
                :key="f.title"
                class="reveal card rounded-lg border border-border bg-card p-4 sm:p-5"
                :style="{ '--i': i }"
              >
                <component :is="f.icon" class="card-icon mb-2 size-5 text-primary" aria-hidden="true" />
                <h3 class="text-base font-semibold">{{ f.title }}</h3>
                <p class="mt-1 text-sm text-muted-foreground">{{ f.text }}</p>
              </li>
            </ul>
          </section>

          <section
            id="drop"
            ref="zoneEl"
            class="drop mb-12 flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-card px-4 py-8 text-center"
            :class="{ armed: dragging, over: overZone }"
            aria-labelledby="drop-title"
          >
            <Upload class="size-6 text-primary" aria-hidden="true" />
            <h2 id="drop-title" class="text-xl font-semibold">Try it with your own file</h2>
            <p class="prompt font-mono text-sm text-muted-foreground max-sm:hidden" aria-hidden="true">
              <span class="typed">&gt; drop a file to begin</span><span class="cursor">_</span>
            </p>
            <div class="flex w-full max-w-xs flex-col gap-2 sm:w-auto sm:max-w-none sm:flex-row sm:justify-center">
              <ElfButton class="h-11 sm:h-9" :disabled="busy" @click="picker?.click()">
                <Upload class="size-4" aria-hidden="true" /> {{ busy ? 'Opening...' : 'Choose a file' }}
              </ElfButton>
              <ElfButton as-child variant="outline" class="h-11 sm:h-9">
                <a href="/app/">Open the app <ArrowRight class="size-4" aria-hidden="true" /></a>
              </ElfButton>
            </div>
            <p class="text-sm text-muted-foreground">Pictures, GIFs and videos. Nothing is uploaded.</p>
            <p class="min-h-5 text-sm text-destructive-text" role="status" aria-live="polite">{{ notice }}</p>
            <input ref="picker" type="file" multiple :accept="PICK_ACCEPT" class="hidden" tabindex="-1" aria-hidden="true" @change="onPick" />
          </section>
        </main>

        <footer class="border-t border-border pt-5 text-center text-sm text-muted-foreground footer-pad">
          <pre class="mx-auto mb-2 w-fit text-left font-mono text-sm leading-[1.05] text-primary" aria-hidden="true">▄▀█ █▀ █▀▀ █ █
█▀█ ▄█ █▄▄ █ █</pre>
          made by xouyi
        </footer>
      </div>
    </ElfTooltipProvider>
  </ElfConfigProvider>
</template>

<style scoped>
.pad-x {
  padding-left: max(1rem, env(safe-area-inset-left));
  padding-right: max(1rem, env(safe-area-inset-right));
}
.footer-pad {
  padding-bottom: max(1.25rem, env(safe-area-inset-bottom));
  padding-left: max(1rem, env(safe-area-inset-left));
  padding-right: max(1rem, env(safe-area-inset-right));
}
header {
  padding-top: env(safe-area-inset-top);
}

/* The ASCII field is the page background: fixed to the viewport, behind everything. */
.field-wrap {
  position: fixed;
  inset: 0;
  z-index: -1;
  overflow: hidden;
}
/* A soft dark pool behind the hero text keeps it readable over the field; it must not widen the page on phones. */
.hero {
  overflow-x: clip;
}
.hero::before {
  pointer-events: none;
}
.hero::before {
  content: '';
  position: absolute;
  inset: -1rem -8rem;
  z-index: -1;
  background: radial-gradient(closest-side, var(--elf-background) 45%, transparent);
}
/* The demo is sized so the whole frame fits in the first screen under the hero (frame 980:630, phone crop 576:720). */
.demo {
  position: relative;
  max-width: max(28rem, min(100%, calc((100dvh - 24rem) * 980 / 630)));
}
@media (max-width: 640px) {
  .demo {
    max-width: none;
  }
}
.frame-d {
  aspect-ratio: 980 / 630;
}
.frame-m {
  aspect-ratio: 576 / 720;
}
.tabs {
  scrollbar-width: none;
}
.chip {
  flex: none;
  min-height: 2.75rem;
  padding: 0 0.875rem;
  border: 1px solid var(--elf-border);
  border-radius: 9999px;
  background: color-mix(in oklab, var(--elf-background) 80%, transparent);
  font-size: 0.875rem;
  color: var(--elf-muted-foreground);
  cursor: pointer;
  transition: color 0.15s, border-color 0.15s, background-color 0.15s;
}
@media (pointer: fine) {
  .chip {
    min-height: 2rem;
  }
}
.chip:hover {
  color: var(--elf-foreground);
}
.chip[aria-selected='true'] {
  border-color: var(--elf-primary);
  color: var(--elf-primary);
  background: color-mix(in oklab, var(--elf-primary) 12%, var(--elf-background));
}
.chip:focus-visible,
.open-link:focus-visible {
  outline: 2px solid var(--elf-ring, var(--elf-primary));
  outline-offset: 2px;
  border-radius: 9999px;
}
.open-link:hover {
  text-decoration: underline;
}

.drop {
  transition: border-color 0.15s, background-color 0.15s;
}
.drop.armed {
  border-color: var(--elf-primary);
}
.drop.over {
  background: color-mix(in oklab, var(--elf-primary) 14%, var(--elf-card, var(--elf-background)));
  box-shadow: 0 0 32px -8px var(--elf-primary);
}
.drop-veil {
  position: fixed;
  inset: max(0.75rem, env(safe-area-inset-top)) max(0.75rem, env(safe-area-inset-right)) max(0.75rem, env(safe-area-inset-bottom)) max(0.75rem, env(safe-area-inset-left));
  z-index: 40;
  display: grid;
  place-items: center;
  border: 2px dashed var(--elf-primary);
  border-radius: 1rem;
  background: color-mix(in oklab, var(--elf-background) 70%, transparent);
  font-size: 1.25rem;
  font-weight: 600;
  color: var(--elf-primary);
  pointer-events: none;
}

.ticker {
  overflow: hidden;
  border-block: 1px solid var(--elf-border);
  padding: 0.5rem 0;
  mask-image: linear-gradient(to right, transparent, black 8%, black 92%, transparent);
  -webkit-mask-image: linear-gradient(to right, transparent, black 8%, black 92%, transparent);
}
.ticker-track {
  display: flex;
  width: max-content;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.875rem;
  color: var(--elf-muted-foreground);
  white-space: pre;
}
.ticker-item {
  padding-right: 3rem;
}
.ticker-chars {
  letter-spacing: 0.15em;
}

.card {
  transition: border-color 0.2s, box-shadow 0.2s;
}
.card:hover,
.card:focus-within {
  border-color: var(--elf-primary);
  box-shadow: 0 0 24px -8px var(--elf-primary);
}
.card-icon {
  transition: transform 0.25s;
}
.card:hover .card-icon {
  transform: translateY(-2px) scale(1.15);
}

.prompt {
  min-height: 1.5em;
}
.typed {
  display: inline-block;
  vertical-align: bottom;
  overflow: hidden;
  white-space: nowrap;
  width: 22ch;
}
.cursor {
  color: var(--elf-primary);
}

@media (prefers-reduced-motion: no-preference) {
  .ticker-track {
    animation: ticker 70s linear infinite;
  }
  .reveal {
    opacity: 0;
    transform: translateY(14px);
    transition: opacity 0.5s ease, transform 0.5s ease, border-color 0.2s, box-shadow 0.2s;
    transition-delay: calc(var(--i, 0) * 70ms), calc(var(--i, 0) * 70ms), 0s, 0s;
  }
  .reveal.is-in {
    opacity: 1;
    transform: none;
  }
  .typed {
    animation: typing 1.6s steps(22) 0.3s both;
  }
  .cursor {
    animation: blink 1s steps(1) infinite;
  }
}
@keyframes ticker {
  to {
    transform: translateX(-50%);
  }
}
@keyframes typing {
  from {
    width: 0;
  }
}
@keyframes blink {
  50% {
    opacity: 0;
  }
}
</style>
