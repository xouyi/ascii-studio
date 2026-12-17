<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ElfButton, ElfDropdownMenu, ElfDropdownMenuContent, ElfDropdownMenuItem, ElfDropdownMenuTrigger, ElfEmpty, ElfEmptyHeader, ElfEmptyTitle, ElfProgress, ElfTooltip, ElfTooltipContent, ElfTooltipTrigger,
} from '@xouyi/elfui'
import { canCopyImage, canExportAudio, canExportTransparentVideo, canExportVideo, exportSize, isVideoQuality, planGif, planVideo, VIDEO_QUALITY_OPTIONS, videoBitrate, videoSize } from '../ascii/export'
import { videoLengthProblem } from '../ascii/frames'
import type { Settings } from '../ascii/settings'
import type { FrameSource } from '../ascii/source'
import {
  busy, canShare, cancelExport, copyAscii, copyHtml, includeAudio, copyPicture, downloadAnsi, downloadHtml, downloadPng, downloadSvg, downloadText, progress, rangeOnly, remainingText, saveGifNow, savePlayerNow, saveShellNow, saveTransparentVideoNow, saveVideoNow, scale, shareNow, SCALE_OPTIONS, videoQuality, watermark,
} from '../composables/useExport'
import { activePreset, chooseFrame, frameCrop } from '../composables/useFrame'
import { hasAudio, loopRange, timelineDuration } from '../composables/useAudioTimeline'
import { qrActive } from '../composables/useQr'
import { ChevronDown, Info } from '@lucide/vue'
import CodePanelSection from './CodePanelSection.vue'
import SelectField from './SelectField.vue'
import SizeSelect from './SizeSelect.vue'
import SwitchField from './SwitchField.vue'

const props = defineProps<{ source: FrameSource | null; settings: Settings }>()

const videoChoice = canExportVideo()
const webmChoice = canExportTransparentVideo()
const imageCopy = canCopyImage()
const audioChoice = canExportAudio()
/** The sound switch appears whenever something would be heard (the video's own sound or an added clip). */
const audioOffer = computed(() => videoChoice && audioChoice && hasAudio.value)
const size = computed(() => (props.source ? exportSize(props.source, props.settings, Number(scale.value), activePreset.value) : null))
const videoPx = computed(() => (props.source?.isAnimated && !props.source.live ? videoSize(props.source, props.settings, Number(scale.value), undefined, activePreset.value) : null))
// A still picture's length changes in place (the source object stays), so the length is read through the store to keep these current.
const gifPlan = computed(() => {
  void timelineDuration.value
  return props.source?.isAnimated && !props.source.live ? planGif(props.source, props.settings, Number(scale.value), activePreset.value) : null
})

const qualityModel = computed({
  get: () => videoQuality.value,
  set: (v: string) => {
    if (isVideoQuality(v)) videoQuality.value = v
  },
})
const sizeLabel = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`)
/** Target bitrate and estimated file size of the video (the encoder may stay below its target on simple pictures). */
const videoEst = computed(() => {
  const v = videoPx.value
  const src = props.source
  if (!v || !src) return null
  const bitrate = videoBitrate(v.width, v.height, videoQuality.value)
  void timelineDuration.value
  return { mbps: Math.round(bitrate / 1e6), bytes: (bitrate * src.duration) / 8 }
})
/**
 * What this browser can really encode for the chosen size and quality (a smaller picture or a lower bitrate than asked for).
 * Reads only the key below and writes only `videoNotes`, so it cannot retrigger itself.
 */
const videoNotes = ref<string[]>([])
const probeKey = computed(() => (videoPx.value && videoChoice ? `${videoPx.value.width}x${videoPx.value.height}|${videoQuality.value}|${scale.value}|${activePreset.value?.id ?? ''}` : ''))
let probeToken = 0
watch(probeKey, async (key) => {
  const token = ++probeToken
  const src = props.source
  if (!key || !src) {
    videoNotes.value = []
    return
  }
  try {
    const plan = await planVideo(src, props.settings, Number(scale.value), videoQuality.value, activePreset.value)
    if (token === probeToken) videoNotes.value = plan?.notes ?? []
  } catch {
    if (token === probeToken) videoNotes.value = []
  }
}, { immediate: true })

/** The preset's size when the encoder limits make the video smaller. */
const videoLimited = computed(() => {
  const p = activePreset.value
  const v = videoPx.value
  return p && v && (v.width !== p.width || v.height !== p.height) ? `Video is limited to ${v.width} x ${v.height} px.` : null
})
/** Spotify Canvas runs 3 to 8 s: the kept range (the timeline's length for a picture with sound). */
const lengthWarning = computed(() => {
  const src = props.source
  if (!src) return null
  const seconds = timelineDuration.value > 0 ? timelineDuration.value : src.isAnimated ? src.duration : 0
  return videoLengthProblem(activePreset.value, seconds)
})

const onVideo = () => props.source && saveVideoNow(props.source, props.settings)
const onWebm = () => props.source && saveTransparentVideoNow(props.source, props.settings)
const onGif = () => props.source && saveGifNow(props.source, props.settings)
</script>

<template>
  <ElfEmpty v-if="!source" class="p-4">
    <ElfEmptyHeader>
      <ElfEmptyTitle>Nothing to export yet</ElfEmptyTitle>
    </ElfEmptyHeader>
  </ElfEmpty>

  <p v-else-if="source.live" class="text-xs text-muted-foreground">Live camera: use Take photo or Record above the preview.</p>

  <div v-else class="grid min-w-0 grid-cols-1 gap-4">
    <section class="grid min-w-0 grid-cols-1 gap-3" aria-labelledby="export-size">
      <div class="flex items-center gap-1">
        <h3 id="export-size" class="text-xs font-medium text-muted-foreground">Size</h3>
        <ElfTooltip>
          <ElfTooltipTrigger as-child>
            <button type="button" class="inline-flex size-5 max-lg:size-8 cursor-help items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="About preview quality">
              <Info class="size-3.5" aria-hidden="true" />
            </button>
          </ElfTooltipTrigger>
          <ElfTooltipContent>The preview is drawn at reduced quality. Saved files are full quality.</ElfTooltipContent>
        </ElfTooltip>
      </div>
      <div v-if="!qrActive" class="grid min-w-0 gap-2">
        <SizeSelect label="Size" :value="frameCrop.ratio" :disabled="!!busy" @change="chooseFrame" />
      </div>
      <SelectField v-if="!activePreset" v-model="scale" label="Scale" :options="SCALE_OPTIONS" />
      <p v-if="size" class="text-xs text-muted-foreground tabular-nums">{{ size.width }} x {{ size.height }} px</p>
      <SwitchField v-if="!qrActive" v-model="watermark" label="Watermark" />
      <p v-if="lengthWarning" class="text-xs text-warning-text">{{ lengthWarning }}</p>
    </section>

    <section class="grid min-w-0 grid-cols-1 gap-2 border-t border-border pt-4" aria-labelledby="export-picture">
      <h3 id="export-picture" class="text-xs font-medium text-muted-foreground">Picture</h3>
      <div class="grid min-w-0 grid-cols-2 gap-2">
        <ElfButton variant="outline" class="min-w-0 max-lg:h-10" :loading="busy === 'png'" :disabled="!!busy" @click="source && downloadPng(source, settings)">Download PNG</ElfButton>
        <ElfButton v-if="imageCopy" variant="outline" class="min-w-0 max-lg:h-10" :loading="busy === 'image'" :disabled="!!busy" @click="source && copyPicture(source, settings)">Copy image</ElfButton>
        <ElfButton variant="outline" class="min-w-0 max-lg:h-10" :disabled="!!busy" @click="source && downloadText(source, settings)">Text file</ElfButton>
        <ElfButton variant="outline" class="min-w-0 max-lg:h-10" :disabled="!!busy" @click="source && copyAscii(source, settings)">Copy text</ElfButton>
        <ElfButton v-if="canShare" variant="outline" class="min-w-0 max-lg:h-10" :disabled="!!busy" @click="source && shareNow(source, settings)">Share</ElfButton>
      </div>
      <ElfDropdownMenu>
        <ElfDropdownMenuTrigger as-child>
          <ElfButton variant="outline" class="w-full min-w-0 max-lg:h-10" :loading="busy === 'html' || busy === 'svg' || busy === 'copyhtml' || busy === 'ans'" :disabled="!!busy">
            More formats
            <ChevronDown class="size-3.5" aria-hidden="true" />
          </ElfButton>
        </ElfDropdownMenuTrigger>
        <ElfDropdownMenuContent align="end">
          <ElfDropdownMenuItem @select="source && downloadHtml(source, settings)">HTML file</ElfDropdownMenuItem>
          <ElfDropdownMenuItem @select="source && downloadSvg(source, settings)">SVG file</ElfDropdownMenuItem>
          <ElfDropdownMenuItem @select="source && downloadAnsi(source, settings)">Save ANSI (.ans)</ElfDropdownMenuItem>
          <ElfDropdownMenuItem @select="source && copyHtml(source, settings)">Copy HTML</ElfDropdownMenuItem>
        </ElfDropdownMenuContent>
      </ElfDropdownMenu>
    </section>

    <CodePanelSection v-if="source.isAnimated && !qrActive" :source="source" />

    <section v-if="source.isAnimated" class="grid min-w-0 grid-cols-1 gap-3 border-t border-border pt-4" aria-labelledby="export-video">
      <h3 id="export-video" class="text-xs font-medium text-muted-foreground">Video</h3>
      <p v-if="!videoChoice" class="text-xs text-warning-text">This browser cannot export video.</p>
      <template v-else>
        <ElfButton variant="outline" class="w-full max-lg:h-10" :loading="busy === 'video'" :disabled="!!busy" @click="onVideo">Save video</ElfButton>
        <ElfButton v-if="webmChoice && settings.transparentBg" variant="outline" class="w-full max-lg:h-10" :loading="busy === 'webm'" :disabled="!!busy" @click="onWebm">Save transparent video (WebM)</ElfButton>
        <SwitchField v-if="loopRange" v-model="rangeOnly" label="Loop range only" />
        <SwitchField v-if="audioOffer" v-model="includeAudio" label="Include sound" />
        <SelectField v-model="qualityModel" label="Video quality" :options="VIDEO_QUALITY_OPTIONS" />
        <div v-if="videoPx && videoEst" class="grid min-w-0 gap-1 text-xs text-muted-foreground tabular-nums">
          <p class="break-words">{{ videoPx.width }} x {{ videoPx.height }} px, {{ videoEst.mbps }} Mbps, up to ~{{ sizeLabel(videoEst.bytes) }}</p>
          <p v-if="videoEst.bytes > 1.5e9" class="break-words text-warning-text">This file may not fit in memory.</p>
          <p v-if="videoLimited" class="break-words text-warning-text">{{ videoLimited }}</p>
          <p v-for="n in videoNotes" :key="n" class="break-words text-warning-text">{{ n }}</p>
        </div>
      </template>
    </section>

    <section v-if="source.isAnimated" class="grid min-w-0 grid-cols-1 gap-2 border-t border-border pt-4" aria-labelledby="export-gif">
      <h3 id="export-gif" class="text-xs font-medium text-muted-foreground">GIF</h3>
      <ElfButton variant="outline" class="w-full max-lg:h-10" :loading="busy === 'gif'" :disabled="!!busy" @click="onGif">Save GIF</ElfButton>
      <SwitchField v-if="loopRange" v-model="rangeOnly" label="Loop range only" />
      <div v-if="gifPlan" class="grid min-w-0 gap-1 text-xs text-muted-foreground tabular-nums">
        <p class="break-words">{{ gifPlan.frames.length }} frames, {{ gifPlan.width }} x {{ gifPlan.height }} px</p>
        <p v-for="n in gifPlan.notices" :key="n" class="break-words text-warning-text">{{ n }}</p>
      </div>
    </section>

    <section v-if="source.isAnimated" class="grid min-w-0 grid-cols-1 gap-2 border-t border-border pt-4" aria-labelledby="export-text-anim">
      <h3 id="export-text-anim" class="text-xs font-medium text-muted-foreground">Text animation</h3>
      <ElfButton variant="outline" class="w-full max-lg:h-10" :loading="busy === 'sh'" :disabled="!!busy" @click="source && saveShellNow(source, settings)">Save terminal animation (.sh)</ElfButton>
      <ElfButton variant="outline" class="w-full max-lg:h-10" :loading="busy === 'player'" :disabled="!!busy" @click="source && savePlayerNow(source, settings)">Save animated HTML</ElfButton>
    </section>

    <div v-if="busy === 'video' || busy === 'gif' || busy === 'sh' || busy === 'player'" class="grid gap-2" role="status">
      <ElfProgress :model-value="Math.round(progress * 100)" :label="busy === 'video' ? 'Video recording progress' : busy === 'gif' ? 'GIF progress' : 'Text animation progress'" />
      <div class="flex items-center justify-between gap-3">
        <span class="text-xs text-muted-foreground tabular-nums">{{ Math.round(progress * 100) }}%<template v-if="remainingText"> · {{ remainingText }}</template></span>
        <ElfButton variant="outline" size="sm" @click="cancelExport">Cancel</ElfButton>
      </div>
    </div>
  </div>
</template>
