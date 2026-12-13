<script setup lang="ts">
import { computed } from 'vue'
import { ElfButton, ElfInput } from '@xouyi/elfui'
import type { RegionBase, RegionKind } from '../ascii/regions'
import { audioSpec, effectiveRegionEnd, setRegionLength, timelineDuration, updateRegion } from '../composables/useAudioTimeline'
import SliderField from './SliderField.vue'
import SwitchField from './SwitchField.vue'

// Where a region sits and how it fades in and out. Shown at the top of the side panel while a region is edited.
const props = defineProps<{ kind: RegionKind; region: RegionBase; /** The fades are set elsewhere (a text's animation lengths). */ noFades?: boolean }>()

const endNow = computed(() => (props.region.toEnd && timelineDuration.value <= 0 ? props.region.end : effectiveRegionEnd(props.region)))
const length = computed(() => Math.max(0, endNow.value - props.region.start))
const round2 = (v: number) => Math.round(v * 100) / 100
const latest = (): RegionBase => (props.kind === 'look' ? audioSpec.lookRegions : props.kind === 'fx' ? audioSpec.fxRegions : audioSpec.textRegions).find((r) => r.id === props.region.id) ?? props.region

/** Applies a typed number; whatever was typed, the field then shows what is really used. */
function onEdge(edge: 'start' | 'end', e: Event) {
  const input = e.target as HTMLInputElement
  if (Number.isFinite(input.valueAsNumber)) updateRegion(props.kind, props.region.id, { [edge]: input.valueAsNumber })
  const r = latest()
  input.value = String(round2(edge === 'end' ? effectiveRegionEnd(r) : r.start))
}
/** The typed length sets the end (start + length). */
function onLength(e: Event) {
  const input = e.target as HTMLInputElement
  setRegionLength(props.kind, props.region.id, input.valueAsNumber)
  const r = latest()
  input.value = String(round2(effectiveRegionEnd(r) - r.start))
}
const toEnd = computed({ get: () => props.region.toEnd, set: (v: boolean) => updateRegion(props.kind, props.region.id, { toEnd: v }) })
const fadeIn = computed({ get: () => props.region.fadeIn, set: (v: number) => updateRegion(props.kind, props.region.id, { fadeIn: v }) })
const fadeOut = computed({ get: () => props.region.fadeOut, set: (v: number) => updateRegion(props.kind, props.region.id, { fadeOut: v }) })
/** One fade over the whole region: the base look turns into this one from its start to its end (a keyframe pair). */
const ramp = () => updateRegion(props.kind, props.region.id, { fadeIn: length.value, fadeOut: 0 })
</script>

<template>
  <div class="mb-4 grid gap-3 border-b border-border pb-4">
    <div class="grid grid-cols-3 gap-3">
      <label class="grid gap-1.5">
        <span class="text-sm font-medium">Start</span>
        <ElfInput type="number" inputmode="decimal" class="tabular-nums max-lg:h-10" :model-value="round2(region.start)" min="0" step="0.1" aria-label="Start in seconds" @change="onEdge('start', $event)" />
      </label>
      <label class="grid gap-1.5">
        <span class="text-sm font-medium">End</span>
        <ElfInput type="number" inputmode="decimal" class="tabular-nums max-lg:h-10" :model-value="round2(endNow)" min="0" step="0.1" :disabled="region.toEnd" aria-label="End in seconds" @change="onEdge('end', $event)" />
      </label>
      <label class="grid gap-1.5">
        <span class="text-sm font-medium">Length</span>
        <ElfInput type="number" inputmode="decimal" class="tabular-nums max-lg:h-10" :model-value="round2(length)" min="0.2" step="0.1" :disabled="region.toEnd" aria-label="Length in seconds" @change="onLength" />
      </label>
    </div>
    <SwitchField v-model="toEnd" label="Until the end" />
    <div v-if="!noFades" class="grid grid-cols-2 gap-3">
      <SliderField v-model="fadeIn" label="Fade in" suffix="s" :decimals="1" :min="0" :max="length" :step="0.05" :default-value="0" />
      <SliderField v-model="fadeOut" label="Fade out" suffix="s" :decimals="1" :min="0" :max="length" :step="0.05" :default-value="0" />
    </div>
    <ElfButton v-if="kind !== 'text' && !noFades" variant="outline" size="sm" class="max-lg:h-10" :disabled="fadeIn >= length && fadeOut === 0" @click="ramp">Ramp over the whole region</ElfButton>
  </div>
</template>
