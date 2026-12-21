<script setup lang="ts">
import { computed, nextTick, reactive, ref, useId, watch } from 'vue'
import { ChevronRight, Plus, Search, Trash2, Undo2 } from '@lucide/vue'
import { ElfButton, ElfCollapsible, ElfCollapsibleContent, ElfCollapsibleTrigger, ElfInput, ElfLabel, ElfRadioGroup, ElfRadioGroupItem, ElfTooltip, ElfTooltipContent, ElfTooltipTrigger, toast } from '@xouyi/elfui'
import { isUserFontId } from '../ascii/fonts'
import { useFonts } from '../composables/useFonts'
import { FINISH_PICKS, matchFinishPick } from '../ascii/finish'
import { sectionDefaults, type SectionId } from '../ascii/lookSections'
import { REGION_LOCKED_KEYS } from '../ascii/regions'
import { baseLook, editingLookRegion } from '../composables/useAudioTimeline'
import { lastPreset, lookActive } from '../composables/useLookPreview'
import { revealRequest, revealSetting, searchOpen } from '../composables/useSettingsSearch'
import { QR_FREE_KEYS, qrActive, qrStartLook } from '../composables/useQr'
import { CHARSETS, CUSTOM_PALETTE_ID, DEFAULT_SETTINGS, FONTS, PALETTES, presetSettings, type ColorMode, type DitherMode, type EdgeMode, type Settings } from '../ascii/settings'
import ColorField from './ColorField.vue'
import HintButton from './HintButton.vue'
import SelectField from './SelectField.vue'
import SettingsSection from './SettingsSection.vue'
import SliderField from './SliderField.vue'
import SwitchField from './SwitchField.vue'

const s = defineModel<Settings>({ required: true })

const customId = useId()
const modes: { value: ColorMode; label: string }[] = [
  { value: 'color', label: 'Colour' },
  { value: 'mono', label: 'Mono' },
  { value: 'tint', label: 'Palette' },
]
const charsetOptions = CHARSETS.map((c) => ({ value: c.id, label: c.label }))
const userFonts = useFonts()
const fontOptions = computed(() => [...FONTS, ...userFonts.fonts.value].map((f) => ({ value: f.id, label: f.label })))
const fontInput = ref<HTMLInputElement | null>(null)
async function onFontFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    s.value.fontId = (await userFonts.add(file)).id
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'This file is not a usable font.')
  }
}
async function removeFont() {
  const id = s.value.fontId
  s.value.fontId = DEFAULT_SETTINGS.fontId
  await userFonts.remove(id).catch(() => {})
}
const paletteOptions = [...PALETTES.map((p) => ({ value: p.id, label: p.label })), { value: CUSTOM_PALETTE_ID, label: 'Custom' }]
const edgeOptions = [
  { value: 'off', label: 'Off' },
  { value: 'over', label: 'Edges over shading' },
  { value: 'only', label: 'Edges only' },
]
const ditherOptions = [
  { value: 'none', label: 'None' },
  { value: 'floyd', label: 'Floyd-Steinberg' },
  { value: 'ordered', label: 'Ordered (Bayer)' },
]

const charset = computed({ get: () => s.value.charset, set: (v: string) => (s.value.charset = v as Settings['charset']) })
const fontId = computed({ get: () => s.value.fontId, set: (v: string) => (s.value.fontId = v) })
const paletteId = computed({ get: () => s.value.paletteId, set: (v: string) => (s.value.paletteId = v) })
const edgeMode = computed({ get: () => s.value.edgeMode, set: (v: string) => (s.value.edgeMode = v as EdgeMode) })
const dither = computed({ get: () => s.value.dither, set: (v: string) => (s.value.dither = v as DitherMode) })
const colorMode = computed({ get: () => s.value.colorMode, set: (v: string) => (s.value.colorMode = v as ColorMode) })
const finishOptions = [...FINISH_PICKS.map((p) => ({ value: p.id, label: p.label })), { value: 'custom', label: 'Custom' }]
const finishPick = computed({
  get: () => matchFinishPick(s.value),
  set: (id: string) => {
    const p = FINISH_PICKS.find((x) => x.id === id)
    if (p) Object.assign(s.value, p.values)
  },
})
const modeIds = modes.map(() => useId())

// Open state: every section is open on load; closing one lasts for the session only.
try {
  localStorage.removeItem('ascii-studio:look-sections:v1') // stale key from older versions
} catch {
  /* storage unavailable */
}
const openState = reactive<Record<SectionId, boolean>>({ characters: true, colour: true, tone: true, detail: true, glow: true, effects: true, finish: true })
function setOpen(id: SectionId, v: boolean) {
  openState[id] = v
}
const openModel = (id: SectionId) => computed({ get: () => openState[id], set: (v: boolean) => setOpen(id, v) })
const open = {
  characters: openModel('characters'), colour: openModel('colour'), tone: openModel('tone'),
  detail: openModel('detail'), glow: openModel('glow'), effects: openModel('effects'), finish: openModel('finish'),
}
const ADVANCED: SectionId[] = ['tone', 'detail', 'glow', 'effects', 'finish']
const ADV_KEY = 'ascii-studio:look-advanced'
const advancedOpen = ref(false)
try {
  advancedOpen.value = localStorage.getItem(ADV_KEY) === '1'
} catch {
  /* storage unavailable */
}
watch(advancedOpen, (v) => {
  try {
    localStorage.setItem(ADV_KEY, v ? '1' : '0')
  } catch {
    /* storage unavailable */
  }
})
// A picked search result: open its section, wait for it to render, then scroll to the control. Runs on mount too (the tab may have just opened).
watch(revealRequest, async (r) => {
  if (!r) return
  revealRequest.value = null
  openState[r.section] = true
  if (ADVANCED.includes(r.section)) advancedOpen.value = true
  await nextTick()
  requestAnimationFrame(() => revealSetting(r.key))
}, { immediate: true, flush: 'post' })
// While a look region is edited its layout keys (columns, characters, font, outlines, ...) belong to the base look: they are hidden and never reset.
const region = computed(() => editingLookRegion.value !== null)
/** Edge strength and the background picker depend on locked keys, which a region takes from the base look. */
const layout = computed(() => (region.value && baseLook.value ? baseLook.value : s.value))
const locked = new Set<string>(REGION_LOCKED_KEYS)
const free = (partial: Partial<Settings>): Partial<Settings> =>
  Object.fromEntries(Object.entries(partial).filter(([k]) => !region.value || !locked.has(k))) as Partial<Settings>
// While a QR code is open only its colours and the Finish overlays are shown (QR_FREE_KEYS); "reset" goes back to the look the code
// started with, never to the app defaults (those would turn the code into a picture).
const qr = qrActive
const edited = computed(() => (lastPreset.value && !lookActive(lastPreset.value, s.value) ? lastPreset.value : null))
function revert() {
  const p = edited.value
  if (!p) return
  const next: Partial<Settings> = presetSettings(p, s.value)
  if (region.value) for (const k of REGION_LOCKED_KEYS) delete next[k]
  Object.assign(s.value, next)
}
const defaultsOf = (id: SectionId): Partial<Settings> => {
  const d = sectionDefaults(id)
  if (!qr.value || !qrStartLook.value) return d
  const start = qrStartLook.value as unknown as Record<string, unknown>
  return Object.fromEntries(Object.keys(d).filter((k) => (QR_FREE_KEYS as readonly string[]).includes(k)).map((k) => [k, start[k]])) as Partial<Settings>
}
const dirty = (id: SectionId) => Object.entries(defaultsOf(id)).some(([k, v]) => !(region.value && locked.has(k)) && (s.value as unknown as Record<string, unknown>)[k] !== v)
const advancedDirty = computed(() => ADVANCED.filter((id) => (id !== 'finish' ? !qr.value : true) && dirty(id)).length)
function reset(id: SectionId) {
  Object.assign(s.value, free(defaultsOf(id)))
}
function resetAll() {
  Object.assign(s.value, qr.value && qrStartLook.value ? qrStartLook.value : free(DEFAULT_SETTINGS))
}
</script>

<template>
  <div class="grid">
    <button
      type="button"
      class="mb-2 flex h-8 w-full items-center gap-2 rounded-md border border-border bg-muted/30 px-2.5 text-xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none max-lg:h-10"
      @click="searchOpen = true"
    >
      <Search class="size-3.5 shrink-0" aria-hidden="true" />
      Search settings
      <kbd class="ml-auto rounded border border-border px-1 font-sans text-[10px] max-lg:hidden" aria-hidden="true">Ctrl K</kbd>
    </button>
    <div v-if="edited" class="mb-2 flex items-center justify-between gap-2 text-xs">
      <span class="truncate text-muted-foreground">{{ edited.label }}</span>
      <ElfButton variant="ghost" size="sm" class="h-7 shrink-0 max-lg:h-10" @click="revert"><Undo2 class="size-3.5" aria-hidden="true" />Revert</ElfButton>
    </div>
    <SettingsSection v-if="!region && !qr" v-model:open="open.characters.value" title="Characters" :dirty="dirty('characters')" @reset="reset('characters')">
      <SliderField v-model="s.cols" hint="cols" data-setting="cols" label="Columns" :min="40" :max="300" :step="2" :default-value="DEFAULT_SETTINGS.cols" />
      <SelectField v-model="charset" hint="charset" data-setting="charset" label="Character set" :options="charsetOptions" />
      <div v-if="s.charset === 'custom'" data-setting="customChars" class="grid gap-2">
        <span class="flex items-center gap-1.5">
          <ElfLabel :for="customId">Custom characters</ElfLabel>
          <HintButton hint="customChars" label="Custom characters" />
        </span>
        <ElfInput :id="customId" class="max-lg:h-10" v-model="s.customChars" placeholder=" .oO@" autocomplete="off" spellcheck="false" />
      </div>
      <SelectField v-model="fontId" hint="fontId" data-setting="fontId" label="Font" :options="fontOptions" />
      <div class="flex items-center gap-2">
        <input ref="fontInput" type="file" class="hidden" accept=".ttf,.otf,.woff,.woff2" aria-label="Choose font file" @change="onFontFile" />
        <ElfButton variant="outline" size="sm" class="max-lg:h-10" @click="fontInput?.click()"><Plus class="size-3.5" aria-hidden="true" />Add font</ElfButton>
        <ElfTooltip v-if="isUserFontId(s.fontId)">
          <ElfTooltipTrigger as-child>
            <ElfButton variant="outline" size="icon" class="size-8 shrink-0 max-lg:size-10" aria-label="Remove font" @click="removeFont"><Trash2 class="size-3.5" aria-hidden="true" /></ElfButton>
          </ElfTooltipTrigger>
          <ElfTooltipContent>Remove font</ElfTooltipContent>
        </ElfTooltip>
      </div>
      <SwitchField v-model="s.bold" hint="bold" data-setting="bold" label="Bold" />
    </SettingsSection>

    <SettingsSection v-model:open="open.colour.value" title="Colour" :dirty="dirty('colour')" @reset="reset('colour')">
      <div v-if="!qr" data-setting="colorMode" class="grid gap-3">
        <span class="flex items-center gap-1.5">
          <span id="color-mode-label" class="text-sm font-medium">Colour mode</span>
          <HintButton hint="colorMode" label="Colour mode" />
        </span>
        <ElfRadioGroup v-model="colorMode" orientation="horizontal" class="flex flex-wrap gap-x-5 gap-y-2" aria-labelledby="color-mode-label">
          <div v-for="(m, i) in modes" :key="m.value" class="flex items-center gap-2 max-lg:min-h-10">
            <ElfRadioGroupItem :id="modeIds[i]" :value="m.value" />
            <ElfLabel :for="modeIds[i]">{{ m.label }}</ElfLabel>
          </div>
        </ElfRadioGroup>
      </div>
      <SliderField v-if="s.colorMode === 'color'" v-model="s.vivid" hint="vivid" data-setting="vivid" label="Vividness" suffix="%" :min="0" :max="100" :default-value="DEFAULT_SETTINGS.vivid" />
      <SliderField v-if="s.colorMode === 'color'" v-model="s.minBrightness" hint="minBrightness" data-setting="minBrightness" label="Minimum brightness" suffix="%" :min="0" :max="80" :default-value="DEFAULT_SETTINGS.minBrightness" />
      <ColorField v-if="qr || s.colorMode === 'mono'" v-model="s.monoColor" hint="monoColor" data-setting="monoColor" :label="qr ? 'Code colour' : 'Text colour'" />
      <SelectField v-if="s.colorMode === 'tint'" v-model="paletteId" hint="paletteId" data-setting="paletteId" label="Palette" :options="paletteOptions" />
      <template v-if="s.colorMode === 'tint' && s.paletteId === CUSTOM_PALETTE_ID">
        <ColorField v-model="s.paletteDark" hint="paletteColors" data-setting="paletteColors" label="Dark" />
        <ColorField v-model="s.paletteMid" hint="paletteColors" data-setting="paletteColors" label="Middle" />
        <ColorField v-model="s.paletteLight" hint="paletteColors" data-setting="paletteColors" label="Light" />
      </template>
      <ColorField v-model="s.bgColor" hint="bgColor" data-setting="bgColor" label="Background" :disabled="layout.transparentBg" />
      <SwitchField v-if="!region && !qr" v-model="s.transparentBg" hint="transparentBg" data-setting="transparentBg" label="Transparent background" />
      <SwitchField v-if="!qr" v-model="s.invert" hint="invert" data-setting="invert" label="Invert" />
    </SettingsSection>

    <ElfCollapsible v-model:open="advancedOpen" class="mt-1 border-t border-border">
      <ElfCollapsibleTrigger
        class="flex min-h-9 max-lg:min-h-10 w-full cursor-pointer items-center gap-1.5 rounded-md text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight class="size-4 shrink-0 text-muted-foreground transition-transform" :class="advancedOpen ? 'rotate-90' : ''" aria-hidden="true" />
        Advanced
        <span v-if="advancedDirty" class="rounded-full bg-primary px-1.5 text-[10px] leading-4 text-primary-foreground" :aria-label="`${advancedDirty} changed`">{{ advancedDirty }}</span>
      </ElfCollapsibleTrigger>
      <ElfCollapsibleContent>
      <SettingsSection v-if="!qr" v-model:open="open.tone.value" title="Tone" :dirty="dirty('tone')" @reset="reset('tone')">
        <SliderField v-model="s.brightness" hint="brightness" data-setting="brightness" label="Brightness" :min="-100" :max="100" :default-value="DEFAULT_SETTINGS.brightness" />
        <SliderField v-model="s.contrast" hint="contrast" data-setting="contrast" label="Contrast" :min="-100" :max="100" :default-value="DEFAULT_SETTINGS.contrast" />
        <SliderField v-model="s.gamma" hint="gamma" data-setting="gamma" label="Gamma" :min="0.3" :max="3" :step="0.05" :decimals="2" :default-value="DEFAULT_SETTINGS.gamma" />
        <SliderField v-model="s.saturation" hint="saturation" data-setting="saturation" label="Saturation" suffix="%" :min="0" :max="300" :default-value="DEFAULT_SETTINGS.saturation" />
      </SettingsSection>

      <SettingsSection v-if="!qr" v-model:open="open.detail.value" title="Detail" :dirty="dirty('detail')" @reset="reset('detail')">
        <SelectField v-if="!region" v-model="edgeMode" hint="edgeMode" data-setting="edgeMode" label="Outlines" :options="edgeOptions" />
        <SliderField v-if="layout.edgeMode !== 'off'" v-model="s.edgeStrength" hint="edgeStrength" data-setting="edgeStrength" label="Edge strength" suffix="%" :min="0" :max="100" :default-value="DEFAULT_SETTINGS.edgeStrength" />
        <SelectField v-model="dither" hint="dither" data-setting="dither" label="Dithering" :options="ditherOptions" />
      </SettingsSection>

      <SettingsSection v-if="!qr" v-model:open="open.glow.value" title="Glow" :dirty="dirty('glow')" @reset="reset('glow')">
        <SliderField v-model="s.glow" hint="glow" data-setting="glow" label="Glow" suffix="%" :min="0" :max="100" :default-value="DEFAULT_SETTINGS.glow" />
        <SliderField v-model="s.glowSpread" hint="glowSpread" data-setting="glowSpread" label="Spread" suffix="%" :min="0" :max="100" :default-value="DEFAULT_SETTINGS.glowSpread" />
      </SettingsSection>

      <SettingsSection v-if="!qr" v-model:open="open.effects.value" title="Effects" :dirty="dirty('effects')" @reset="reset('effects')">
        <SliderField v-model="s.hue" hint="hue" data-setting="hue" label="Hue shift" suffix="°" :min="0" :max="360" :default-value="DEFAULT_SETTINGS.hue" />
        <SliderField v-model="s.rgbSplit" hint="rgbSplit" data-setting="rgbSplit" label="RGB split" suffix="%" :min="0" :max="100" :default-value="DEFAULT_SETTINGS.rgbSplit" />
      </SettingsSection>

      <SettingsSection v-model:open="open.finish.value" title="Finish" :dirty="dirty('finish')" @reset="reset('finish')">
        <SelectField v-model="finishPick" data-setting="finish" label="Finish" :options="finishOptions" />
        <SliderField v-model="s.grain" hint="grain" data-setting="grain" label="Grain" suffix="%" :min="0" :max="100" :default-value="DEFAULT_SETTINGS.grain" />
        <SliderField v-model="s.vignette" hint="vignette" data-setting="vignette" label="Vignette" suffix="%" :min="0" :max="100" :default-value="DEFAULT_SETTINGS.vignette" />
        <SliderField v-model="s.scanlines" hint="scanlines" data-setting="scanlines" label="Scanlines" suffix="%" :min="0" :max="100" :default-value="DEFAULT_SETTINGS.scanlines" />
        <SliderField v-model="s.paper" hint="paper" data-setting="paper" label="Paper" suffix="%" :min="0" :max="100" :default-value="DEFAULT_SETTINGS.paper" />
        <SliderField v-model="s.dust" hint="dust" data-setting="dust" label="Dust and scratches" suffix="%" :min="0" :max="100" :default-value="DEFAULT_SETTINGS.dust" />
        <SliderField v-model="s.age" hint="age" data-setting="age" label="Age" suffix="%" :min="0" :max="100" :default-value="DEFAULT_SETTINGS.age" />
        <SliderField v-model="s.lightLeak" hint="lightLeak" data-setting="lightLeak" label="Light leak" suffix="%" :min="0" :max="100" :default-value="DEFAULT_SETTINGS.lightLeak" />
      </SettingsSection>
      </ElfCollapsibleContent>
    </ElfCollapsible>

    <ElfButton variant="outline" size="sm" class="mt-3 max-lg:h-10" @click="resetAll">Reset all settings</ElfButton>
  </div>
</template>
