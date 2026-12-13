<script setup lang="ts">
import { computed, reactive } from 'vue'
import { ElfButton, ElfTextarea, ElfToggleGroup, ElfToggleGroupItem } from '@xouyi/elfui'
import type { TextRegion } from '../ascii/regions'
import { MAX_TEXT_LENGTH, TEXT_ANIMS, TEXT_DEFAULTS, TEXT_FONTS, TEXT_PRESETS, TEXT_RANGES, presetStyle, type TextFields, type TextMode } from '../ascii/textStyle'
import { effectiveRegionEnd, updateRegion, updateText } from '../composables/useAudioTimeline'
import ColorField from './ColorField.vue'
import RegionTiming from './RegionTiming.vue'
import SelectField from './SelectField.vue'
import SettingsSection from './SettingsSection.vue'
import SliderField from './SliderField.vue'
import SwitchField from './SwitchField.vue'

// The side panel's Text tab: every field of the selected text region. A `grid` text only has the text, colour and position.
const props = defineProps<{ region: TextRegion }>()

type Loose = { [K in keyof TextFields]: TextFields[K] extends string ? string : TextFields[K] }
/** Every text field as a v-model: reads the region, writes through updateText (which validates). */
const m = reactive(
  Object.fromEntries(
    (Object.keys(TEXT_DEFAULTS) as (keyof TextFields)[]).map((k) => [k, computed({ get: () => props.region[k], set: (v) => updateText(props.region.id, { [k]: v }) })]),
  ),
) as unknown as Loose
const overlay = computed(() => props.region.mode === 'overlay')
const mode = computed({ get: () => props.region.mode, set: (v: string | undefined) => v && updateText(props.region.id, { mode: v as TextMode }) })

const fontOptions = TEXT_FONTS.map((f) => ({ value: f.id, label: f.label }))
const alignOptions = [{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }]
const animOptions = TEXT_ANIMS.map((a) => ({ value: a.value as string, label: a.label }))
const R = TEXT_RANGES
const D = TEXT_DEFAULTS

// Open state: every section is open at first; closing one lasts for the session only.
const open = reactive<Record<string, boolean>>({ text: true, presets: true, font: true, colour: true, outline: false, shadow: false, background: false, position: true, animation: true, timing: true })
const section = (id: string) => computed({ get: () => open[id]!, set: (v: boolean) => (open[id] = v) })
const o = Object.fromEntries(Object.keys(open).map((id) => [id, section(id)]))

const dirty = (keys: (keyof TextFields)[]) => keys.some((k) => props.region[k] !== D[k])
const reset = (keys: (keyof TextFields)[]) => updateText(props.region.id, Object.fromEntries(keys.map((k) => [k, D[k]])))
const FONT: (keyof TextFields)[] = ['font', 'size', 'bold', 'italic', 'upper', 'align', 'spacing', 'lineHeight']
const COLOUR: (keyof TextFields)[] = ['color', 'opacity']
const OUTLINE: (keyof TextFields)[] = ['outlineColor', 'outlineWidth']
const SHADOW: (keyof TextFields)[] = ['shadowColor', 'shadowBlur', 'shadowOffset']
const BOX: (keyof TextFields)[] = ['boxOn', 'boxColor', 'boxOpacity', 'boxPad', 'boxRadius']
const POSITION: (keyof TextFields)[] = ['x', 'y', 'rotation']
const ANIM: (keyof TextFields)[] = ['animIn', 'animOut']

const length = computed(() => Math.max(0, effectiveRegionEnd(props.region) - props.region.start))
const fadeIn = computed({ get: () => props.region.fadeIn, set: (v: number) => updateRegion('text', props.region.id, { fadeIn: v }) })
const fadeOut = computed({ get: () => props.region.fadeOut, set: (v: number) => updateRegion('text', props.region.id, { fadeOut: v }) })
</script>

<template>
  <div class="grid">
    <SettingsSection v-model:open="o.text!.value" title="Text" :dirty="false">
      <ElfTextarea v-model="m.text" :rows="3" :maxlength="MAX_TEXT_LENGTH" spellcheck="false" aria-label="Text" />
      <ElfToggleGroup v-model="mode" type="single" variant="outline" size="sm" joined aria-label="Text style">
        <ElfToggleGroupItem value="overlay">Overlay</ElfToggleGroupItem>
        <ElfToggleGroupItem value="grid">Grid</ElfToggleGroupItem>
      </ElfToggleGroup>
    </SettingsSection>

    <SettingsSection v-if="overlay" v-model:open="o.presets!.value" title="Style presets" :dirty="false">
      <div class="grid grid-cols-3 gap-2">
        <ElfButton v-for="p in TEXT_PRESETS" :key="p.id" variant="outline" size="sm" class="max-lg:h-10" @click="updateText(region.id, presetStyle(p.id))">{{ p.label }}</ElfButton>
      </div>
    </SettingsSection>

    <SettingsSection v-if="overlay" v-model:open="o.font!.value" title="Font" :dirty="dirty(FONT)" @reset="reset(FONT)">
      <SelectField v-model="m.font" label="Font" :options="fontOptions" />
      <SliderField v-model="m.size" label="Size" suffix="%" :decimals="1" :min="R.size[0]" :max="R.size[1]" :step="0.5" :default-value="D.size" />
      <SwitchField v-model="m.bold" label="Bold" />
      <SwitchField v-model="m.italic" label="Italic" />
      <SwitchField v-model="m.upper" label="Uppercase" />
      <SelectField v-model="m.align" label="Align" :options="alignOptions" />
      <SliderField v-model="m.spacing" label="Letter spacing" suffix="%" :min="R.spacing[0]" :max="R.spacing[1]" :default-value="D.spacing" />
      <SliderField v-model="m.lineHeight" label="Line height" suffix="%" :min="R.lineHeight[0]" :max="R.lineHeight[1]" :step="5" :default-value="D.lineHeight" />
    </SettingsSection>

    <SettingsSection v-model:open="o.colour!.value" title="Colour" :dirty="dirty(COLOUR)" @reset="reset(COLOUR)">
      <ColorField v-model="m.color" label="Colour" />
      <SliderField v-if="overlay" v-model="m.opacity" label="Opacity" suffix="%" :min="R.opacity[0]" :max="R.opacity[1]" :default-value="D.opacity" />
    </SettingsSection>

    <SettingsSection v-if="overlay" v-model:open="o.outline!.value" title="Outline" :dirty="dirty(OUTLINE)" @reset="reset(OUTLINE)">
      <ColorField v-model="m.outlineColor" label="Colour" />
      <SliderField v-model="m.outlineWidth" label="Width" suffix="%" :decimals="1" :min="R.outlineWidth[0]" :max="R.outlineWidth[1]" :step="0.5" :default-value="D.outlineWidth" />
    </SettingsSection>

    <SettingsSection v-if="overlay" v-model:open="o.shadow!.value" title="Shadow" :dirty="dirty(SHADOW)" @reset="reset(SHADOW)">
      <ColorField v-model="m.shadowColor" label="Colour" />
      <SliderField v-model="m.shadowBlur" label="Blur" :min="R.shadowBlur[0]" :max="R.shadowBlur[1]" :default-value="D.shadowBlur" />
      <SliderField v-model="m.shadowOffset" label="Offset" :min="R.shadowOffset[0]" :max="R.shadowOffset[1]" :default-value="D.shadowOffset" />
    </SettingsSection>

    <SettingsSection v-if="overlay" v-model:open="o.background!.value" title="Background" :dirty="dirty(BOX)" @reset="reset(BOX)">
      <SwitchField v-model="m.boxOn" label="Box" />
      <template v-if="region.boxOn">
        <ColorField v-model="m.boxColor" label="Colour" />
        <SliderField v-model="m.boxOpacity" label="Opacity" suffix="%" :min="R.boxOpacity[0]" :max="R.boxOpacity[1]" :default-value="D.boxOpacity" />
        <SliderField v-model="m.boxPad" label="Padding" suffix="%" :min="R.boxPad[0]" :max="R.boxPad[1]" :default-value="D.boxPad" />
        <SliderField v-model="m.boxRadius" label="Corner radius" :min="R.boxRadius[0]" :max="R.boxRadius[1]" :default-value="D.boxRadius" />
      </template>
    </SettingsSection>

    <SettingsSection v-model:open="o.position!.value" title="Position" :dirty="dirty(POSITION)" @reset="reset(POSITION)">
      <SliderField v-model="m.x" label="X" suffix="%" :min="R.x[0]" :max="R.x[1]" :default-value="D.x" />
      <SliderField v-model="m.y" label="Y" suffix="%" :min="R.y[0]" :max="R.y[1]" :default-value="D.y" />
      <SliderField v-if="overlay" v-model="m.rotation" label="Rotation" suffix="°" :min="R.rotation[0]" :max="R.rotation[1]" :default-value="D.rotation" />
    </SettingsSection>

    <SettingsSection v-if="overlay" v-model:open="o.animation!.value" title="Animation" :dirty="dirty(ANIM)" @reset="reset(ANIM)">
      <SelectField v-model="m.animIn" label="In" :options="animOptions" />
      <SliderField v-model="fadeIn" label="In length" suffix="s" :decimals="1" :min="0" :max="length" :step="0.05" :default-value="0" />
      <SelectField v-model="m.animOut" label="Out" :options="animOptions" />
      <SliderField v-model="fadeOut" label="Out length" suffix="s" :decimals="1" :min="0" :max="length" :step="0.05" :default-value="0" />
    </SettingsSection>

    <SettingsSection v-model:open="o.timing!.value" title="Timing" :dirty="false">
      <RegionTiming kind="text" :region="region" :no-fades="overlay" class="!mb-0 !border-b-0 !pb-0" />
    </SettingsSection>
  </div>
</template>
