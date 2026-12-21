<script setup lang="ts">
import { reactive } from 'vue'
import { ElfButton, ElfFileUpload, toast } from '@xouyi/elfui'
import { Camera, Film, Image, MonitorUp, Play, QrCode } from '@lucide/vue'
import { MAX_BATCH } from '../ascii/batch'
import { MAX_SEQ_CLIPS } from '../ascii/sequenceTimeline'
import { ACCEPT, IMAGE_ACCEPT } from '../constants'
import type { EditMode } from '../composables/useEditMode'
import { cameraStarting, cameraSupported, screenSupported, startCamera } from '../composables/useCamera'

import type { FrameSource } from '../ascii/source'

// `source` hands the app a ready-made source that does not come from a file (for example a camera).
const emit = defineEmits<{ pick: [files: File[], mode: EditMode]; demo: [name: 'night' | 'looks' | 'sequence']; source: [source: FrameSource]; qr: [] }>()
defineProps<{ loading?: boolean }>()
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
  { name: 'night', label: 'Night scene', short: 'Night' },
  { name: 'looks', label: 'Look changes', short: 'Looks' },
  { name: 'sequence', label: 'Picture sequence', short: 'Sequence' },
] as const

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
  <div class="flex flex-1 items-center justify-center overflow-y-auto rounded-xl border border-border bg-card p-3 sm:p-8">
    <div class="m-auto grid w-full max-w-2xl gap-3 sm:gap-4">
      <div class="grid gap-3 sm:grid-cols-2">
        <div v-for="c in CARDS" :key="c.mode" class="grid cursor-pointer gap-2" @click="onZoneClick">
          <h2 class="flex items-center gap-2 text-sm font-medium"><component :is="c.icon" class="size-4" aria-hidden="true" />{{ c.title }}</h2>
          <ElfFileUpload :model-value="picked[c.mode]" dropzone-class="max-sm:py-4" :accept="c.accept" multiple :max-files="c.max" :label="`Upload ${c.title.toLowerCase()}`" @update:model-value="onFiles(c.mode, $event)" @reject="onReject">
            {{ c.hint }}
          </ElfFileUpload>
        </div>
      </div>
      <div class="grid grid-cols-3 gap-2">
        <ElfButton v-for="d in DEMOS" :key="d.name" variant="outline" class="max-lg:h-10" :disabled="loading" :aria-label="d.label" @click="emit('demo', d.name)">
          <Play class="size-4 shrink-0" aria-hidden="true" />
          <span class="truncate sm:hidden" aria-hidden="true">{{ d.short }}</span>
          <span class="truncate max-sm:hidden" aria-hidden="true">{{ d.label }}</span>
        </ElfButton>
      </div>
      <div class="grid auto-cols-fr grid-flow-col gap-2">
        <ElfButton v-if="canCamera" variant="outline" class="max-lg:h-10" :disabled="starting" :loading="starting" @click="useCamera">
          <Camera v-if="!starting" class="size-4" aria-hidden="true" />
          <span class="truncate">Use camera</span>
        </ElfButton>
        <ElfButton v-if="canScreen" variant="outline" class="max-lg:h-10" :disabled="starting" @click="shareScreen">
          <MonitorUp class="size-4 shrink-0" aria-hidden="true" />
          <span class="truncate">Share screen</span>
        </ElfButton>
        <ElfButton variant="outline" class="max-lg:h-10" @click="emit('qr')">
          <QrCode class="size-4 shrink-0" aria-hidden="true" />
          <span class="truncate">QR code</span>
        </ElfButton>
      </div>
    </div>
  </div>
</template>
