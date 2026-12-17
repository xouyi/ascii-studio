<script setup lang="ts">
// One-click export in the header: PNG for a still, MP4 (with sound) for a clip; other formats in the menu.
// Shares the "one export at a time" state with the Export tab through useExport.
import { computed } from 'vue'
import {
  ElfButton, ElfDropdownMenu, ElfDropdownMenuContent, ElfDropdownMenuItem, ElfDropdownMenuLabel, ElfDropdownMenuSeparator, ElfDropdownMenuTrigger, ElfProgress, ElfTooltip,
  ElfTooltipContent, ElfTooltipTrigger,
} from '@xouyi/elfui'
import { ChevronDown, Copy, Download, Film, Image as ImageIcon, Share2, SlidersHorizontal, X } from '@lucide/vue'
import { canCopyImage, canExportVideo } from '../ascii/export'
import { presetName } from '../ascii/frames'
import { quickExportKind } from '../ascii/quickExportPlan'
import type { Settings } from '../ascii/settings'
import type { FrameSource } from '../ascii/source'
import { hasAudio, timelineDuration } from '../composables/useAudioTimeline'
import { busy, cancelExport, copyPicture, downloadPng, canShare, includeAudio, progress, remainingText, saveGifNow, saveVideoNow, shareNow } from '../composables/useExport'
import { activePreset } from '../composables/useFrame'
import { showSettingsTab } from '../composables/useSettingsTab'

const props = defineProps<{ source: FrameSource; settings: Settings }>()

const canVideo = canExportVideo()
const canCopy = canCopyImage()

const kind = computed(() =>
  quickExportKind({ live: !!props.source.live, animated: props.source.isAnimated, timeline: timelineDuration.value > 0, canVideo }),
)
const running = computed(() => busy.value === 'video' || busy.value === 'gif')
const percent = computed(() => Math.round(progress.value * 100))
const tip = computed(() => (kind.value === 'video' ? (hasAudio.value && includeAudio.value ? 'Save MP4 with sound' : 'Save MP4') : kind.value === 'gif' ? 'Save GIF' : 'Save PNG'))
const showPng = computed(() => kind.value !== 'png')
const showGif = computed(() => props.source.isAnimated && !props.source.live && kind.value !== 'gif')

const saveVideo = () => saveVideoNow(props.source, props.settings)
const saveGif = () => saveGifNow(props.source, props.settings)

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
          <ElfButton size="sm" class="rounded-r-none max-lg:h-10" :loading="!!busy" :disabled="!!busy" @click="primary">
            <Download v-if="!busy" class="size-4" aria-hidden="true" />
            Export
          </ElfButton>
        </ElfTooltipTrigger>
        <ElfTooltipContent>{{ tip }}</ElfTooltipContent>
      </ElfTooltip>
      <ElfDropdownMenu>
        <ElfTooltip>
          <ElfTooltipTrigger as-child>
            <ElfDropdownMenuTrigger as-child>
              <ElfButton variant="secondary" size="sm" class="rounded-l-none border-l border-border px-1.5 max-lg:h-10" aria-label="More export options" :disabled="!!busy">
                <ChevronDown class="size-4" aria-hidden="true" />
              </ElfButton>
            </ElfDropdownMenuTrigger>
          </ElfTooltipTrigger>
          <ElfTooltipContent>Other formats</ElfTooltipContent>
        </ElfTooltip>
        <ElfDropdownMenuContent align="end" class="max-w-[min(16rem,calc(100vw-1rem))]">
          <template v-if="activePreset">
            <ElfDropdownMenuLabel class="text-xs font-normal text-muted-foreground tabular-nums">{{ presetName(activePreset) }} · {{ activePreset.width }} x {{ activePreset.height }}</ElfDropdownMenuLabel>
            <ElfDropdownMenuSeparator />
          </template>
          <ElfDropdownMenuItem v-if="showPng" @select="downloadPng(source, settings)">
            <ImageIcon class="size-4" aria-hidden="true" />
            PNG of this frame
          </ElfDropdownMenuItem>
          <ElfDropdownMenuItem v-if="showGif" @select="saveGif">
            <Film class="size-4" aria-hidden="true" />
            GIF
          </ElfDropdownMenuItem>
          <ElfDropdownMenuItem v-if="canCopy" @select="copyPicture(source, settings)">
            <Copy class="size-4" aria-hidden="true" />
            Copy image
          </ElfDropdownMenuItem>
          <ElfDropdownMenuItem v-if="canShare" @select="shareNow(source, settings)">
            <Share2 class="size-4" aria-hidden="true" />
            Share
          </ElfDropdownMenuItem>
          <ElfDropdownMenuSeparator />
          <ElfDropdownMenuItem @select="showSettingsTab('export')">
            <SlidersHorizontal class="size-4" aria-hidden="true" />
            More options
          </ElfDropdownMenuItem>
        </ElfDropdownMenuContent>
      </ElfDropdownMenu>
    </template>
  </div>
</template>
