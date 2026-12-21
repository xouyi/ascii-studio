<script setup lang="ts">
import { ref, watch } from 'vue'
import { ElfButton, ElfFileUpload, toast } from '@xouyi/elfui'
import { Camera, MonitorUp, Play, QrCode } from '@lucide/vue'
import { MAX_SEQ_CLIPS } from '../ascii/sequenceTimeline'
import { ACCEPT } from '../constants'
import { cameraStarting, cameraSupported, screenSupported, startCamera } from '../composables/useCamera'

import type { FrameSource } from '../ascii/source'

// `source` hands the app a ready-made source that does not come from a file (for example a camera).
const emit = defineEmits<{ pick: [files: File[]]; demo: [name: 'night' | 'looks' | 'sequence']; source: [source: FrameSource]; qr: [] }>()
defineProps<{ loading?: boolean }>()
const files = ref<File[]>([])

watch(files, (list) => {
  // Only react to a real pick. Clearing the list assigns a new array, which runs this watcher
  // again; resetting an already empty list would do that forever (production Vue does not stop it).
  if (list.length === 0) return
  files.value = []
  emit('pick', list)
})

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

const zone = ref<HTMLDivElement>()
/** A click anywhere on the drop zone opens the file picker, not only on the "browse" button. */
function onZoneClick(e: MouseEvent) {
  if ((e.target as HTMLElement).closest('button, a, input, label')) return
  zone.value?.querySelector<HTMLInputElement>('input[type=file]')?.click()
}

function onReject(items: { file: File; message: string }[]) {
  toast.error(items.length > 1 ? 'Some files were not accepted.' : 'The file was not accepted.', { description: items[0]?.message })
}
</script>

<template>
  <div class="flex flex-1 items-center justify-center overflow-y-auto rounded-xl border border-border bg-card p-3 sm:p-8">
    <div class="m-auto grid w-full max-w-lg gap-3 sm:gap-4">
      <div ref="zone" class="cursor-pointer" @click="onZoneClick">
        <ElfFileUpload v-model="files" dropzone-class="max-sm:py-4" :accept="ACCEPT" multiple :max-files="MAX_SEQ_CLIPS" label="Upload file" @reject="onReject">
          PNG, JPG, WebP, AVIF, GIF, MP4, WebM, MOV
        </ElfFileUpload>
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
