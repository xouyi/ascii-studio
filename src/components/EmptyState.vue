<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { ElfButton, ElfFileUpload, ElfTooltip, ElfTooltipContent, ElfTooltipProvider, ElfTooltipTrigger, toast } from '@xouyi/elfui'
import { Camera, Film, Image, Images, MonitorUp, Moon, Palette, Play, QrCode } from '@lucide/vue'
import { MAX_BATCH } from '../ascii/batch'
import { MAX_SEQ_CLIPS } from '../ascii/sequenceTimeline'
import { ACCEPT, IMAGE_ACCEPT } from '../constants'
import type { EditMode } from '../composables/useEditMode'
import { cameraStarting, cameraSupported, screenSupported, startCamera } from '../composables/useCamera'

import type { FrameSource } from '../ascii/source'

// `source` hands the app a ready-made source that does not come from a file (for example a camera).
const emit = defineEmits<{ pick: [files: File[], mode: EditMode]; demo: [name: 'night' | 'looks' | 'sequence' | 'picture']; source: [source: FrameSource]; qr: [] }>()
defineProps<{ loading?: boolean }>()
// Last-used mode (written by App.vue) gets the highlight.
const lastMode = ((): EditMode | null => {
  try {
    const v = localStorage.getItem('ascii-studio:last-mode')
    return v === 'image' || v === 'video' ? v : null
  } catch {
    return null
  }
})()
const picked = reactive<Record<EditMode, File[]>>({ image: [], video: [] })

const CARDS = [
  { mode: 'image', title: 'Image', hint: 'PNG, JPG, WebP, AVIF', icon: Image, accept: IMAGE_ACCEPT, max: MAX_BATCH },
  { mode: 'video', title: 'Video', hint: 'MP4, WebM, MOV, GIF, or pictures as clips', icon: Film, accept: ACCEPT, max: MAX_SEQ_CLIPS },
] as const

function onFiles(mode: EditMode, list: File[]) {
  // Only react to a real pick: clearing the list below calls this again with an empty one.
  if (list.length === 0) return
  picked[mode] = []
  emit('pick', list, mode)
}

const DEMOS = [
  { name: 'night', label: 'Night scene', short: 'Night', icon: Moon },
  { name: 'looks', label: 'Look changes', short: 'Looks', icon: Palette },
  { name: 'sequence', label: 'Picture sequence', short: 'Sequence', icon: Images },
] as const

// A small ramp-drawn blob; the phase moves it for the animated Video preview.
const RAMP = ' .:-=+*#%@'
function art(phase: number): string {
  const rows: string[] = []
  for (let y = 0; y < 4; y++) {
    let r = ''
    for (let x = 0; x < 26; x++) {
      const v = (Math.sin(x * 0.45 + phase) + Math.cos(y * 1.1 - phase * 0.7) + 2) / 4
      r += RAMP[Math.min(RAMP.length - 1, Math.floor(v * RAMP.length))]
    }
    rows.push(r)
  }
  return rows.join('\n')
}
const still = art(1)
const frames = Array.from({ length: 6 }, (_, i) => art(i * 1.05))
const frame = ref(0)
let timer = 0
onMounted(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  timer = window.setInterval(() => (frame.value = (frame.value + 1) % frames.length), 150)
})
onBeforeUnmount(() => clearInterval(timer))

const canCamera = cameraSupported
const canScreen = screenSupported
const starting = cameraStarting

async function useCamera() {
  const source = await startCamera()
  if (source) emit('source', source)
}

async function shareScreen() {
  const source = await startCamera('screen')
  if (source) emit('source', source)
}

/** A click anywhere on a drop zone opens the file picker, not only on the "browse" button. */
function onZoneClick(e: MouseEvent) {
  if ((e.target as HTMLElement).closest('button, a, input, label')) return
  ;(e.currentTarget as HTMLElement).querySelector<HTMLInputElement>('input[type=file]')?.click()
}

function onReject(items: { file: File; message: string }[]) {
  toast.error(items.length > 1 ? 'Some files were not accepted.' : 'The file was not accepted.', { description: items[0]?.message })
}
</script>

<template>
  <ElfTooltipProvider>
    <div class="@container flex flex-1 items-center justify-center overflow-y-auto rounded-xl border border-border bg-card p-3 sm:p-8">
      <div class="m-auto grid w-full max-w-2xl gap-3 sm:gap-4">
        <div class="grid gap-3 @lg:grid-cols-2">
          <div
            v-for="c in CARDS"
            :key="c.mode"
            class="@container grid cursor-pointer content-start gap-2 rounded-lg p-2"
            :class="[c.mode === lastMode && 'order-first ring-1 ring-primary/50', c.mode === lastMode && c.mode === 'image' && '@lg:order-none']"
            @click="onZoneClick"
          >
            <h2 class="flex items-center gap-2 text-sm font-medium"><component :is="c.icon" class="size-4" aria-hidden="true" />{{ c.title }}</h2>
            <pre class="h-16 select-none overflow-hidden rounded-md bg-muted/40 px-2 py-1 font-mono text-[10px] leading-[14px] text-muted-foreground" aria-hidden="true">{{ c.mode === 'image' ? still : frames[frame] }}</pre>
            <ElfFileUpload :model-value="picked[c.mode]" dropzone-class="max-sm:py-4" :accept="c.accept" multiple :max-files="c.max" :label="`Upload ${c.title.toLowerCase()}`" @update:model-value="onFiles(c.mode, $event)" @reject="onReject">
              {{ c.hint }}
            </ElfFileUpload>
            <div class="grid grid-cols-3 gap-1.5" @click.stop>
              <template v-if="c.mode === 'image'">
                <ElfButton variant="outline" size="sm" class="col-span-3 max-lg:h-10" :disabled="loading" @click="emit('demo', 'picture')">
                  <Play class="size-4 shrink-0" aria-hidden="true" />Try a sample
                </ElfButton>
              </template>
              <template v-else>
                <span class="col-span-3 text-xs text-muted-foreground">Try a demo</span>
                <ElfTooltip v-for="d in DEMOS" :key="d.name">
                  <ElfTooltipTrigger as-child>
                    <ElfButton variant="outline" size="sm" class="max-lg:h-10" :disabled="loading" :aria-label="d.label" @click="emit('demo', d.name)">
                      <component :is="d.icon" class="size-4 shrink-0" aria-hidden="true" />
                      <span class="hidden @[13rem]:inline" aria-hidden="true">{{ d.short }}</span>
                    </ElfButton>
                  </ElfTooltipTrigger>
                  <ElfTooltipContent>{{ d.label }}</ElfTooltipContent>
                </ElfTooltip>
              </template>
            </div>
          </div>
        </div>
        <div class="grid auto-cols-fr grid-flow-col gap-2">
          <ElfTooltip v-if="canCamera">
            <ElfTooltipTrigger as-child>
              <ElfButton variant="outline" class="max-lg:h-10" aria-label="Use camera" :disabled="starting" :loading="starting" @click="useCamera">
                <Camera v-if="!starting" class="size-4" aria-hidden="true" />
                <span class="hidden @md:inline">Use camera</span>
              </ElfButton>
            </ElfTooltipTrigger>
            <ElfTooltipContent>Use camera</ElfTooltipContent>
          </ElfTooltip>
          <ElfTooltip v-if="canScreen">
            <ElfTooltipTrigger as-child>
              <ElfButton variant="outline" class="max-lg:h-10" aria-label="Share screen" :disabled="starting" @click="shareScreen">
                <MonitorUp class="size-4 shrink-0" aria-hidden="true" />
                <span class="hidden @md:inline">Share screen</span>
              </ElfButton>
            </ElfTooltipTrigger>
            <ElfTooltipContent>Share screen</ElfTooltipContent>
          </ElfTooltip>
          <ElfTooltip>
            <ElfTooltipTrigger as-child>
              <ElfButton variant="outline" class="max-lg:h-10" aria-label="QR code" @click="emit('qr')">
                <QrCode class="size-4 shrink-0" aria-hidden="true" />
                <span class="hidden @md:inline">QR code</span>
              </ElfButton>
            </ElfTooltipTrigger>
            <ElfTooltipContent>QR code</ElfTooltipContent>
          </ElfTooltip>
        </div>
      </div>
    </div>
  </ElfTooltipProvider>
</template>
