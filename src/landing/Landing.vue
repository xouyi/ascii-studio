<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { ElfButton, ElfConfigProvider, ElfTooltip, ElfTooltipContent, ElfTooltipProvider, ElfTooltipTrigger } from '@xouyi/elfui'
import { ArrowRight, Film, Lock, Palette, Share2, Download, AudioLines, Play, Pause } from '@lucide/vue'
import AsciiField from './AsciiField.vue'
import DecodeText from './DecodeText.vue'
import { useReveal } from './useReveal'

// Plain URLs from public/, bound at runtime so the build does not need the files.
const DEMO = { video: '/demo.mp4', poster: '/demo-poster.jpg', width: 1920, height: 1080 }
// Phones get no video: the desktop UI is unreadable at that size.
const PHONE_QUERY = '(max-width: 640px)'
const HEADLINE = 'Turn pictures, GIFs and videos into ASCII art'

// Chosen once at setup (client-only app) so the first paint already has the right aspect ratio.
const phoneMq = window.matchMedia(PHONE_QUERY)
const phone = ref(phoneMq.matches)
const onPhoneChange = (e: MediaQueryListEvent) => {
  phone.value = e.matches
}

const reduced = ref(false)
const playing = ref(false)
const videoEl = ref<HTMLVideoElement | null>(null)
const featuresEl = ref<HTMLElement | null>(null)

onMounted(() => {
  reduced.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  phoneMq.addEventListener('change', onPhoneChange)
})
onBeforeUnmount(() => phoneMq.removeEventListener('change', onPhoneChange))
useReveal(featuresEl)

function toggle() {
  const v = videoEl.value
  if (!v) return
  if (v.paused) void v.play().catch(() => {})
  else v.pause()
}

const features = [
  { icon: Palette, title: 'Colour, mono and palette', text: 'Three modes and 26 built-in presets, with glow, dithering and outlines.' },
  { icon: Film, title: 'Video and GIF', text: 'Play on a timeline, trim, and join several clips into a sequence.' },
  { icon: AudioLines, title: 'Sound and Audio FX', text: 'Add music and let the look pulse with the bass, mids and beat.' },
  { icon: Download, title: 'Six export formats', text: 'PNG, GIF, MP4, TXT, HTML and SVG.' },
  { icon: Share2, title: 'Ready-made sizes', text: 'Spotify cover and Canvas, Discord and YouTube banners, profile photos, stories.' },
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

          <section v-if="!phone" class="demo mx-auto" aria-label="Demo video">
            <div class="overflow-hidden rounded-xl border border-border bg-card">
              <div class="flex items-center gap-3 border-b border-border px-3 py-2">
                <span class="flex gap-1.5" aria-hidden="true">
                  <span class="size-2.5 rounded-full bg-muted-foreground/40"></span>
                  <span class="size-2.5 rounded-full bg-muted-foreground/40"></span>
                  <span class="size-2.5 rounded-full bg-primary"></span>
                </span>
                <span class="min-w-0 flex-1 truncate font-mono text-sm text-muted-foreground">ascii-studio — demo</span>
                <ElfTooltip v-if="!reduced">
                  <ElfTooltipTrigger as-child>
                    <ElfButton variant="ghost" size="icon" class="-my-1 size-8 max-sm:size-11" :aria-label="playing ? 'Pause demo' : 'Play demo'" @click="toggle">
                      <Pause v-if="playing" class="size-4" aria-hidden="true" />
                      <Play v-else class="size-4" aria-hidden="true" />
                    </ElfButton>
                  </ElfTooltipTrigger>
                  <ElfTooltipContent>{{ playing ? 'Pause' : 'Play' }}</ElfTooltipContent>
                </ElfTooltip>
              </div>
              <div>
                <video
                  ref="videoEl"
                  class="block aspect-video h-auto w-full"
                  :width="DEMO.width"
                  :height="DEMO.height"
                  :autoplay="!reduced"
                  :controls="reduced"
                  muted
                  loop
                  playsinline
                  preload="metadata"
                  :poster="DEMO.poster"
                  aria-label="Demo: a snowy night scene drawn in ASCII characters"
                  @play="playing = true"
                  @pause="playing = false"
                >
                  <source :src="DEMO.video" type="video/mp4" />
                </video>
              </div>
            </div>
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

          <section class="mb-12 flex flex-col items-center gap-4 rounded-xl border border-border bg-card px-4 py-8 text-center">
            <h2 class="text-xl font-semibold">Try it with your own file</h2>
            <p class="prompt font-mono text-sm text-muted-foreground" aria-hidden="true">
              <span class="typed">&gt; drop a file to begin</span><span class="cursor">_</span>
            </p>
            <ElfButton as-child class="h-11 max-sm:w-full max-sm:max-w-xs sm:h-9">
              <a href="/app/">Open the app <ArrowRight class="size-4" aria-hidden="true" /></a>
            </ElfButton>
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
/* A soft dark pool behind the hero text keeps it readable over the field. */
.hero::before {
  content: '';
  position: absolute;
  inset: -1rem -8rem;
  z-index: -1;
  background: radial-gradient(closest-side, var(--elf-background) 45%, transparent);
}
/* The demo is sized so the whole frame fits in the first screen under the hero. */
.demo {
  max-width: max(28rem, min(100%, calc((100dvh - 22.5rem) * 16 / 9)));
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
