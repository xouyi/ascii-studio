<script setup lang="ts">
import { ref } from 'vue'
import { ElfButton, ElfDropdownMenu, ElfDropdownMenuContent, ElfDropdownMenuItem, ElfDropdownMenuTrigger } from '@xouyi/elfui'
import { Camera, Film, Image, Images, MonitorUp, Moon, Palette, Play, QrCode } from '@lucide/vue'
import { ACCEPT, IMAGE_ACCEPT } from '../constants'
import type { EditMode } from '../composables/useEditMode'
import { cameraStarting, cameraSupported, screenSupported, startCamera } from '../composables/useCamera'
import type { FrameSource } from '../ascii/source'

// `source` hands the app a ready-made source that does not come from a file (for example a camera).
const emit = defineEmits<{ pick: [files: File[], mode: EditMode]; demo: [name: 'night' | 'looks' | 'sequence' | 'picture']; source: [source: FrameSource]; qr: [] }>()
defineProps<{ loading?: boolean }>()

const CARDS = [
  { mode: 'image', title: 'Image', hint: 'PNG, JPG, WebP, AVIF', icon: Image, accept: IMAGE_ACCEPT },
  { mode: 'video', title: 'Video', hint: 'MP4, WebM, MOV, GIF, pictures', icon: Film, accept: ACCEPT },
] as const

const DEMOS = [
  { name: 'picture', label: 'Picture', icon: Image },
  { name: 'night', label: 'Night scene', icon: Moon },
  { name: 'looks', label: 'Look changes', icon: Palette },
  { name: 'sequence', label: 'Picture sequence', icon: Images },
] as const

const over = ref<EditMode | null>(null)
const input = ref<HTMLInputElement>()
let mode: EditMode = 'image'

function browse(c: (typeof CARDS)[number]) {
  mode = c.mode
  input.value!.accept = c.accept
  input.value!.click()
}
function pick(list: FileList | null | undefined, m: EditMode) {
  const files = Array.from(list ?? [])
  if (files.length > 0) emit('pick', files, m)
}
function onChange(e: Event) {
  const el = e.target as HTMLInputElement
  pick(el.files, mode)
  el.value = '' // the same file can be picked again
}
function onDrop(e: DragEvent, m: EditMode) {
  over.value = null
  pick(e.dataTransfer?.files, m)
}

async function start(kind?: 'screen') {
  const source = await startCamera(kind)
  if (source) emit('source', source)
}
</script>

<template>
  <div class="@container flex flex-1 overflow-y-auto rounded-xl border border-border bg-card p-3 sm:p-8">
    <div class="m-auto grid w-full max-w-2xl gap-4">
      <div class="grid gap-3 @md:grid-cols-2">
        <button
          v-for="c in CARDS"
          :key="c.mode"
          type="button"
          class="flex min-h-36 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-input bg-field-bg p-4 text-center outline-none transition-colors hover:border-primary hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none @md:min-h-52"
          :class="over === c.mode && 'border-primary bg-accent'"
          :disabled="loading"
          @click="browse(c)"
          @dragover.prevent="over = c.mode"
          @dragleave="over = null"
          @drop.prevent="onDrop($event, c.mode)"
        >
          <component :is="c.icon" class="pointer-events-none mb-2 size-7" aria-hidden="true" />
          <span class="pointer-events-none text-base font-medium">{{ c.title }}</span>
          <span class="pointer-events-none text-xs text-muted-foreground">{{ c.hint }}</span>
        </button>
      </div>
      <input ref="input" type="file" multiple hidden aria-label="Choose files" @change="onChange" />
      <div class="grid grid-cols-2 gap-1 @md:flex @md:justify-center">
        <ElfButton v-if="cameraSupported" variant="ghost" size="sm" class="max-lg:h-10" :disabled="cameraStarting" @click="start()">
          <Camera class="size-4" aria-hidden="true" />Camera
        </ElfButton>
        <ElfButton v-if="screenSupported" variant="ghost" size="sm" class="max-lg:h-10" :disabled="cameraStarting" @click="start('screen')">
          <MonitorUp class="size-4" aria-hidden="true" />Screen
        </ElfButton>
        <ElfButton variant="ghost" size="sm" class="max-lg:h-10" @click="emit('qr')">
          <QrCode class="size-4" aria-hidden="true" />QR code
        </ElfButton>
        <ElfDropdownMenu>
          <ElfDropdownMenuTrigger as-child>
            <ElfButton variant="ghost" size="sm" class="max-lg:h-10" :disabled="loading">
              <Play class="size-4" aria-hidden="true" />Demos
            </ElfButton>
          </ElfDropdownMenuTrigger>
          <ElfDropdownMenuContent>
            <ElfDropdownMenuItem v-for="d in DEMOS" :key="d.name" @select="emit('demo', d.name)">
              <component :is="d.icon" class="size-4" aria-hidden="true" />{{ d.label }}
            </ElfDropdownMenuItem>
          </ElfDropdownMenuContent>
        </ElfDropdownMenu>
      </div>
    </div>
  </div>
</template>
