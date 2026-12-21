<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElfButton, ElfTabs, ElfTabsContent, ElfTabsList, ElfTabsTrigger } from '@xouyi/elfui'
import { AudioLines, CodeXml, Download, LayoutGrid, QrCode, SlidersHorizontal, Type } from '@lucide/vue'
import type { Settings } from '../ascii/settings'
import type { FrameSource } from '../ascii/source'
import { activeFxRegion, baseLook, clearRegionSelection, editingFxRegion, editingLookRegion, editingTextRegion, effectiveRegionEnd, hasAudio, timelineDuration } from '../composables/useAudioTimeline'
import { isTyping } from '../composables/keys'
import { editMode } from '../composables/useEditMode'
import { qrActive } from '../composables/useQr'
import { searchOpen } from '../composables/useSettingsSearch'
import { settingsTab, type SettingsTab } from '../composables/useSettingsTab'
import { formatTime } from './timeline/timelineMath'
import AppearanceTab from './AppearanceTab.vue'
import PresetsTab from './PresetsTab.vue'
import RegionTiming from './RegionTiming.vue'
import SettingsSearch from './SettingsSearch.vue'
import TextTab from './TextTab.vue'

// Tabs that are not open at start are their own chunks (App.vue fetches them at idle time).
const ExportTab = defineAsyncComponent(() => import('./ExportTab.vue'))
const ReactiveTab = defineAsyncComponent(() => import('./ReactiveTab.vue'))
const CodePanelSection = defineAsyncComponent(() => import('./CodePanelSection.vue'))
const QrTab = defineAsyncComponent(() => import('./QrTab.vue'))

const settings = defineModel<Settings>({ required: true })
const props = defineProps<{ source: FrameSource | null }>()


// Ctrl/Cmd+K opens the settings search anywhere outside text fields (this panel is always mounted).
function onSearchKey(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k' || isTyping(e.target)) return
  e.preventDefault()
  searchOpen.value = !searchOpen.value
}
onMounted(() => window.addEventListener('keydown', onSearchKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onSearchKey))

/** Audio FX are a video thing (none in Image mode). They need a timeline or sound, or any open source (Live mic works on a camera, a screen and a still too); a QR code has none. */
const bar = ref<HTMLElement | null>(null)
const audioFx = computed(() => !qrActive.value && editMode.value === 'video' && (timelineDuration.value > 0 || hasAudio.value || !!props.source))
/** The Code tab needs a source that is not live (a camera or screen has no timeline to type along) and no QR code. */
const codeTab = computed(() => !!props.source && !props.source.live && !qrActive.value)
/** The shown tab: Audio FX and Code fall back to Look while they are unavailable, without touching the stored choice. */
const active = computed({
  get: (): SettingsTab => {
    const t = settingsTab.value
    // A QR code has its own tabs (QR, Look, Export); the others are not there while one is open.
    if (qrActive.value) return t === 'look' || t === 'export' ? t : 'qr'
    if (t === 'qr') return 'presets'
    if (t === 'text') return editingTextRegion.value ? 'text' : 'look'
    if (t === 'code') return codeTab.value ? t : 'look'
    return t === 'audiofx' && !audioFx.value ? 'look' : t
  },
  set: (v: string) => {
    settingsTab.value = v as SettingsTab
    // A new tab starts at its top, not at the scroll position of the one before.
    void nextTick(() => bar.value?.closest('aside')?.scrollTo({ top: 0 }))
  },
})

// The Text tab only exists while a text region is edited; when it is gone the panel goes back to the Look tab (reads the selection, writes the tab).
watch(editingTextRegion, (r) => {
  if (!r && settingsTab.value === 'text') settingsTab.value = 'look'
})

/**
 * What the tab edits, shown on the tabs where it matters. Look / Presets (timeline projects): the selected look region (with
 * Done) or the base look. Audio FX: the selected region (with Done) or the one under the playhead; nothing when there is none.
 */
// Icon over label with an underline on the active tab: six tabs fit 380 px without crowding, and each reads at a glance.
const TAB =
  'relative h-12 min-w-0 flex-1 flex-col gap-1 rounded-md border-0 px-1 text-[11px] leading-none hover:bg-accent/50 data-[state=active]:bg-transparent data-[state=active]:shadow-none ' +
  "after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-transparent after:transition-colors after:content-[''] data-[state=active]:after:bg-foreground"
const TONES = {
  look: { box: 'border-track-look/50 bg-track-look/10', dot: 'bg-track-look' },
  fx: { box: 'border-track-fx/50 bg-track-fx/10', dot: 'bg-track-fx' },
  text: { box: 'border-info/50 bg-info/10', dot: 'bg-info' },
}
const banner = computed((): { tone: keyof typeof TONES; done: boolean; text: string } | null => {
  const range = (r: { start: number; end: number; toEnd: boolean }) => `${formatTime(r.start, 1)} – ${formatTime(effectiveRegionEnd(r), 1)}`
  if (active.value === 'audiofx') {
    const r = activeFxRegion.value
    return r ? { tone: 'fx', done: editingFxRegion.value !== null, text: r.name ? `${r.name} · ${range(r)}` : `Audio FX region · ${range(r)}` } : null
  }
  if (active.value === 'text') {
    const r = editingTextRegion.value
    return r ? { tone: 'text', done: true, text: r.name ? `${r.name} · ${range(r)}` : `Text · ${range(r)}` } : null
  }
  if (qrActive.value || (active.value !== 'presets' && active.value !== 'look')) return null
  const r = editingLookRegion.value
  if (r) return { tone: 'look', done: true, text: r.name ? `${r.name} · ${range(r)}` : `Look region · ${range(r)}` }
  return null
})
</script>

<template>
  <ElfTabs v-model="active" class="w-full">
    <!-- Stays at the top of the scrolling panel. Sticky offsets are measured inside the panel's padding, so the bar is
         pulled up by that padding (-top-3) to sit flush with the edge and hide what scrolls under it. -->
    <div ref="bar" class="sticky -top-3 z-20 -mx-3 -mt-3 bg-background px-3 pt-3 pb-2">
      <ElfTabsList aria-label="Setting groups" class="h-auto w-full gap-0.5 rounded-none border-b border-border bg-transparent p-0">
        <ElfTabsTrigger v-if="qrActive" value="qr" :class="TAB"><QrCode aria-hidden="true" />QR</ElfTabsTrigger>
        <ElfTabsTrigger v-else value="presets" :class="TAB"><LayoutGrid aria-hidden="true" />Presets</ElfTabsTrigger>
        <ElfTabsTrigger value="look" :class="TAB"><SlidersHorizontal aria-hidden="true" />Look</ElfTabsTrigger>
        <ElfTabsTrigger v-if="audioFx" value="audiofx" :class="TAB"><AudioLines aria-hidden="true" />Audio FX</ElfTabsTrigger>
        <ElfTabsTrigger v-if="editingTextRegion" value="text" :class="TAB"><Type aria-hidden="true" />Text</ElfTabsTrigger>
        <ElfTabsTrigger v-if="codeTab" value="code" :class="TAB"><CodeXml aria-hidden="true" />Code</ElfTabsTrigger>
        <ElfTabsTrigger value="export" :class="TAB"><Download aria-hidden="true" />Export</ElfTabsTrigger>
      </ElfTabsList>
      <div
        v-if="banner"
        class="mt-2 flex items-center gap-2 rounded-md border py-1 pl-2.5 text-xs"
        :class="[TONES[banner.tone].box, banner.done ? 'pr-1' : 'pr-2.5']"
        role="status"
      >
        <span class="size-2 shrink-0 rounded-full" :class="TONES[banner.tone].dot" aria-hidden="true" />
        <span class="min-w-0 flex-1 truncate">{{ banner.text }}</span>
        <ElfButton v-if="banner.done" variant="ghost" size="sm" class="h-6 px-2 text-xs max-lg:h-9" @click="clearRegionSelection">Done</ElfButton>
      </div>
    </div>
    <ElfTabsContent v-if="qrActive" value="qr" class="pt-3"><QrTab :font-id="settings.fontId" /></ElfTabsContent>
    <ElfTabsContent v-else value="presets" class="pt-3"><PresetsTab v-model="settings" :source="source" /></ElfTabsContent>
    <ElfTabsContent value="look" class="pt-2">
      <RegionTiming v-if="editingLookRegion" kind="look" :region="editingLookRegion" class="mt-1" />
      <AppearanceTab v-model="settings" />
    </ElfTabsContent>
    <ElfTabsContent v-if="audioFx" value="audiofx" class="pt-3">
      <RegionTiming v-if="activeFxRegion" kind="fx" :region="activeFxRegion" />
      <ReactiveTab />
    </ElfTabsContent>
    <ElfTabsContent v-if="editingTextRegion" value="text" class="pt-2"><TextTab :region="editingTextRegion" /></ElfTabsContent>
    <ElfTabsContent v-if="codeTab && source" value="code" class="pt-3"><CodePanelSection :source="source" /></ElfTabsContent>
    <ElfTabsContent value="export" class="pt-3"><ExportTab :source="source" :settings="baseLook ?? settings" /></ElfTabsContent>
    <SettingsSearch :settings="settings" />
  </ElfTabs>
</template>
