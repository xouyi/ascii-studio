<script setup lang="ts">
// One-click export in the header: PNG for a still, MP4 (with sound) for a clip; other formats in the menu.
// Shares the "one export at a time" state with the Export tab through useExport.
import { computed, ref } from 'vue'
import {
  ElfButton, ElfPopover, ElfPopoverContent, ElfPopoverTrigger, ElfProgress, ElfToggleGroup, ElfToggleGroupItem, ElfTooltip,
  ElfTooltipContent, ElfTooltipTrigger,
} from '@xouyi/elfui'
import { ChevronDown, Download, Share2, SlidersHorizontal, X } from '@lucide/vue'
import { canExportVideo } from '../ascii/export'
import { quickExportKind } from '../ascii/quickExportPlan'
import type { Settings } from '../ascii/settings'
import type { FrameSource } from '../ascii/source'
import { hasAudio, timelineDuration } from '../composables/useAudioTimeline'
import { busy, cancelExport, downloadHtml, downloadPng, downloadSvg, downloadText, canShare, includeAudio, progress, remainingText, saveGifNow, saveVideoNow, scale, SCALE_OPTIONS, shareNow } from '../composables/useExport'
import { activePreset } from '../composables/useFrame'
import { showSettingsTab } from '../composables/useSettingsTab'

const props = defineProps<{ source: FrameSource; settings: Settings }>()

const canVideo = canExportVideo()

const kind = computed(() =>
  quickExportKind({ live: !!props.source.live, animated: props.source.isAnimated, timeline: timelineDuration.value > 0, canVideo }),
)
const running = computed(() => busy.value === 'video' || busy.value === 'gif')
const percent = computed(() => Math.round(progress.value * 100))
const tip = computed(() => (kind.value === 'video' ? (hasAudio.value && includeAudio.value ? 'Save MP4 with sound' : 'Save MP4') : kind.value === 'gif' ? 'Save GIF' : 'Save PNG'))
const animated = computed(() => props.source.isAnimated && !props.source.live)
type Fmt = 'png' | 'txt' | 'svg' | 'html' | 'mp4' | 'gif'
const open = ref(false)
const fmt = ref<Fmt>('png')
const formats = computed<Fmt[]>(() => ['png', 'txt', 'svg', 'html', ...(animated.value ? (canVideo ? ['mp4', 'gif'] : ['gif']) as Fmt[] : [])])
// The chosen format falls back to the one-click default whenever it is not offered for this source.
const chosen = computed<Fmt>(() => (formats.value.includes(fmt.value) ? fmt.value : kind.value === 'video' ? 'mp4' : kind.value === 'gif' ? 'gif' : 'png'))

const saveVideo = () => saveVideoNow(props.source, props.settings)
const saveGif = () => saveGifNow(props.source, props.settings)

function download() {
  open.value = false
  const f = chosen.value
  if (f === 'mp4') void saveVideo()
  else if (f === 'gif') void saveGif()
  else if (f === 'txt') void downloadText(props.source, props.settings)
  else if (f === 'svg') void downloadSvg(props.source, props.settings)
  else if (f === 'html') void downloadHtml(props.source, props.settings)
  else void downloadPng(props.source, props.settings)
}

function primary() {
  if (kind.value === 'video') void saveVideo()
  else if (kind.value === 'gif') void saveGif()
  else void downloadPng(props.source, props.settings)
}
</script>

<template>
  <div v-if="kind !== 'hidden'" class="flex items-center" data-quick-export>
    <div v-if="running" class="flex items-center gap-2" role="status">
      <ElfProgress :model-value="percent" :label="busy === 'video' ? 'Video export progress' : 'GIF export progress'" class="w-24" />
      <span class="w-9 text-right text-xs text-muted-foreground tabular-nums">{{ percent }}%</span>
      <span v-if="remainingText" class="text-xs whitespace-nowrap text-muted-foreground tabular-nums max-sm:hidden">{{ remainingText }}</span>
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <ElfButton variant="outline" size="icon" class="size-8 max-lg:size-10" aria-label="Cancel export" @click="cancelExport">
            <X class="size-4" aria-hidden="true" />
          </ElfButton>
        </ElfTooltipTrigger>
        <ElfTooltipContent>Cancel export</ElfTooltipContent>
      </ElfTooltip>
    </div>
    <template v-else>
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <ElfButton size="sm" class="rounded-r-none max-lg:h-10 max-sm:w-10 max-sm:px-0" aria-label="Export" :loading="!!busy" :disabled="!!busy" @click="primary">
            <Download v-if="!busy" class="size-4" aria-hidden="true" />
            <span class="max-sm:hidden">Export</span>
          </ElfButton>
        </ElfTooltipTrigger>
        <ElfTooltipContent>{{ tip }}</ElfTooltipContent>
      </ElfTooltip>
      <ElfPopover v-model:open="open">
        <ElfTooltip>
          <ElfTooltipTrigger as-child>
            <ElfPopoverTrigger as-child>
              <ElfButton variant="secondary" size="sm" class="rounded-l-none border-l border-border px-1.5 max-lg:h-10" aria-label="Export options" :disabled="!!busy">
                <ChevronDown class="size-4" aria-hidden="true" />
              </ElfButton>
            </ElfPopoverTrigger>
          </ElfTooltipTrigger>
          <ElfTooltipContent>Format and size</ElfTooltipContent>
        </ElfTooltip>
        <ElfPopoverContent align="end" class="flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-3 p-3">
          <div class="flex flex-col gap-1.5">
            <span class="text-xs text-muted-foreground">Format</span>
            <ElfToggleGroup :model-value="chosen" type="single" variant="outline" size="sm" joined class="flex-wrap" aria-label="Format" @update:model-value="(v) => (fmt = (v as Fmt) ?? fmt)">
              <ElfToggleGroupItem v-for="f in formats" :key="f" :value="f" class="max-lg:h-10">{{ f === 'mp4' ? 'MP4' : f.toUpperCase() }}</ElfToggleGroupItem>
            </ElfToggleGroup>
          </div>
          <div v-if="!activePreset && chosen !== 'txt'" class="flex flex-col gap-1.5">
            <span class="text-xs text-muted-foreground">Scale</span>
            <ElfToggleGroup :model-value="scale" type="single" variant="outline" size="sm" joined aria-label="Scale" @update:model-value="(v) => (scale = (v as string) || scale)">
              <ElfToggleGroupItem v-for="o in SCALE_OPTIONS" :key="o.value" :value="o.value" class="max-lg:h-10">{{ o.label }}</ElfToggleGroupItem>
            </ElfToggleGroup>
          </div>
          <ElfButton class="max-lg:h-10" @click="download">
            <Download class="size-4" aria-hidden="true" />
            Download {{ chosen === 'mp4' ? 'MP4' : chosen.toUpperCase() }}
          </ElfButton>
          <div class="flex gap-1">
            <ElfButton v-if="canShare" variant="ghost" size="sm" class="max-lg:h-10" @click="open = false; shareNow(source, settings)">
              <Share2 class="size-4" aria-hidden="true" />
              Share
            </ElfButton>
            <ElfButton variant="ghost" size="sm" class="max-lg:h-10" @click="open = false; showSettingsTab('export')">
              <SlidersHorizontal class="size-4" aria-hidden="true" />
              More options
            </ElfButton>
          </div>
        </ElfPopoverContent>
      </ElfPopover>
    </template>
  </div>
</template>
