<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import {
  ElfButton, ElfSelect, ElfSelectContent, ElfSelectGroup, ElfSelectItem, ElfSelectLabel, ElfSelectTrigger, ElfSelectValue,
  ElfTooltip, ElfTooltipContent, ElfTooltipTrigger, toast,
} from '@xouyi/elfui'
import { Mic, Plus, Save, Trash2, WandSparkles } from '@lucide/vue'
import { presetGroups, REACTIVE_PRESETS, suggestReactive } from '../ascii/audio/reactive'
import { MAX_RULES } from '../ascii/audio/types'
import { MAX_FX_PRESETS } from '../ascii/fxPresets'
import { activeFx, addFxRegionHere, addRule, applyFxTo, applyReactivePreset, envelopes, hasAudio, liveMic, removeRule, requestAnalysis, setReactive, startLiveMic, stopLiveMic, timelineDuration, updateRule } from '../composables/useAudioTimeline'
import Meters from './reactive/Meters.vue'
import RuleRow from './reactive/RuleRow.vue'
import { useFxPresets } from '../composables/useFxPresets'
import { defaultNewRule, matchingPreset, matchingSaved, rulesKey } from './reactive/logic'
import SliderField from './SliderField.vue'

// The meters and Auto need envelopes even while the master switch is off.
const release = requestAnalysis()
// Watcher added by Auto while it waits for an analysis; see runAuto.
let stopWaiting: (() => void) | null = null
onBeforeUnmount(() => {
  stopWaiting?.()
  release()
})

// With no Audio FX region under the playhead (and none selected) the tab shows its empty state: Auto and the preset picker
// still work (they create the region), the rest waits for one.
const intensity = computed({ get: () => activeFx.value?.intensity ?? 100, set: (v: number) => setReactive({ intensity: v }) })
const sensitivity = computed({ get: () => activeFx.value?.sensitivity ?? 50, set: (v: number) => setReactive({ sensitivity: v }) })
const smoothing = computed({ get: () => activeFx.value?.smoothing ?? 40, set: (v: number) => setReactive({ smoothing: v }) })
const rules = computed(() => activeFx.value?.rules ?? [])
const full = computed(() => rules.value.length >= MAX_RULES)
const groups = presetGroups()

// Live mic: the tab edits the Live settings while it is on (the store's activeFx and the edit actions switch over).
const live = computed(() => liveMic.value === 'on')
async function toggleLive() {
  if (liveMic.value === 'starting') return
  if (live.value) return stopLiveMic()
  if (!(await startLiveMic()) && liveMic.value === 'off') toast.error('The microphone is not available.')
}

// Saved presets (the user's own), matched on rules + intensity + sensitivity + smoothing.
const saved = useFxPresets()
const savedMatch = computed(() => (activeFx.value ? matchingSaved(activeFx.value, saved.presets.value) : null))
const activePreset = computed(() => (savedMatch.value ? null : matchingPreset(rules.value, REACTIVE_PRESETS)))
const savedFull = computed(() => saved.isFull())
const saveBlocked = computed(() => savedFull.value || rules.value.length === 0)
const dialogOpen = ref(false)

// Mounted (and its chunk fetched) the first time it is opened.
const PresetNameDialog = defineAsyncComponent(() => import('./PresetNameDialog.vue'))
const dialogSeen = ref(false)
watch(dialogOpen, (v) => { if (v) dialogSeen.value = true })
const dialogInitial = computed(() => (dialogOpen.value ? saved.suggestName() : ''))

const SAVED = 'saved:'
// Picker: shows the matching preset, or the placeholder for a custom / Auto-tuned rule set.
const picked = computed({
  get: () => (savedMatch.value ? SAVED + savedMatch.value : (activePreset.value ?? '')),
  set: (id: string) => {
    if (!id) return
    if (id.startsWith(SAVED)) {
      const p = saved.presets.value.find((x) => x.id === id.slice(SAVED.length))
      if (p) applyFxTo(null, p, p.label)
    } else applyReactivePreset(id)
  },
})
const activeHint = computed(() => REACTIVE_PRESETS.find((p) => p.id === activePreset.value)?.hint ?? '')

function onSaveName(name: string) {
  const fx = activeFx.value
  const p = fx ? saved.add(name, fx) : null
  if (p) toast.success(`Saved "${p.label}".`)
}
function deleteSaved() {
  if (savedMatch.value) saved.remove(savedMatch.value)
}

// Auto: the status line stays only while the rules are still exactly what Auto applied.
const analysing = ref(false)
const autoApplied = ref<{ key: string; why: string } | null>(null)
const autoWhy = computed(() => (autoApplied.value && autoApplied.value.key === rulesKey(rules.value) ? autoApplied.value.why : ''))

function applyAuto() {
  const s = suggestReactive(envelopes.value)
  applyFxTo(null, { rules: s.rules, sensitivity: s.sensitivity, smoothing: s.smoothing })
  autoApplied.value = { key: rulesKey(rules.value), why: s.why }
}

function runAuto() {
  if (analysing.value || !hasAudio.value) return
  if (envelopes.value) return applyAuto()
  analysing.value = true
  // One-shot: reads envelopes / hasAudio, writes only the local `analysing` flag and (through applyAuto) the rules; it stops itself first.
  const stop = watch([envelopes, hasAudio], () => {
    if (envelopes.value || !hasAudio.value) {
      const ok = !!envelopes.value
      stop()
      stopWaiting = null
      analysing.value = false
      if (ok) applyAuto()
    }
  })
  stopWaiting = stop
}

function addRegion() {
  if (!addFxRegionHere()) toast.error('No room for another region.')
}
function add() {
  const r = defaultNewRule(rules.value)
  if (r) addRule(r)
}
</script>

<template>
  <div class="grid gap-4">
    <ElfButton variant="outline" size="sm" class="w-full max-lg:h-10" :aria-pressed="live" :loading="liveMic === 'starting'" :class="live ? 'border-primary text-primary' : ''" @click="toggleLive">
      <Mic class="size-3.5" aria-hidden="true" />
      Live mic
    </ElfButton>
    <div v-if="live" class="-mt-2 flex items-center gap-2 rounded-md border border-track-fx/50 bg-track-fx/10 py-1 pr-1 pl-2.5 text-xs" role="status">
      <span class="size-2 shrink-0 rounded-full bg-track-fx" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate">Live · microphone</span>
      <ElfButton variant="ghost" size="sm" class="h-6 px-2 text-xs max-lg:h-9" @click="stopLiveMic">Off</ElfButton>
    </div>
    <SliderField v-if="activeFx" v-model="intensity" label="Intensity" suffix="%" :min="0" :max="300" :step="5" :default-value="100" />

    <div class="grid gap-2">
      <div class="flex items-center gap-2">
        <ElfTooltip>
          <ElfTooltipTrigger as-child>
            <!-- a span keeps the tooltip reachable while the button is disabled -->
            <span class="shrink-0" :tabindex="hasAudio && !live ? undefined : 0">
              <ElfButton variant="secondary" size="sm" class="max-lg:h-10" :disabled="!hasAudio || analysing || live" @click="runAuto">
                <WandSparkles class="size-3.5" aria-hidden="true" />
                {{ analysing ? 'Analysing…' : 'Auto' }}
              </ElfButton>
            </span>
          </ElfTooltipTrigger>
          <ElfTooltipContent>{{ live ? 'Not in Live mode' : hasAudio ? 'Pick rules from this track' : 'Needs sound' }}</ElfTooltipContent>
        </ElfTooltip>
        <span class="min-w-0 truncate text-xs text-muted-foreground" role="status">{{ autoWhy }}</span>
      </div>
      <div class="flex items-center gap-1.5">
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <div class="min-w-0 flex-1">
            <ElfSelect v-model="picked">
              <ElfSelectTrigger size="sm" class="w-full" aria-label="Preset">
                <ElfSelectValue placeholder="Preset" />
              </ElfSelectTrigger>
              <ElfSelectContent>
                <ElfSelectGroup v-if="saved.presets.value.length">
                  <ElfSelectLabel>Saved</ElfSelectLabel>
                  <ElfSelectItem v-for="p in saved.presets.value" :key="p.id" :value="SAVED + p.id">{{ p.label }}</ElfSelectItem>
                </ElfSelectGroup>
                <ElfSelectGroup v-for="g in groups" :key="g.group">
                  <ElfSelectLabel>{{ g.group }}</ElfSelectLabel>
                  <ElfSelectItem v-for="p in g.presets" :key="p.id" :value="p.id" :title="p.hint">{{ p.label }}</ElfSelectItem>
                </ElfSelectGroup>
              </ElfSelectContent>
            </ElfSelect>
          </div>
        </ElfTooltipTrigger>
        <ElfTooltipContent v-if="activeHint">{{ activeHint }}</ElfTooltipContent>
      </ElfTooltip>
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <!-- a span keeps the tooltip reachable while the button is disabled -->
          <span class="shrink-0" :tabindex="saveBlocked ? 0 : undefined">
            <ElfButton variant="outline" size="icon" class="size-8 max-lg:size-10" aria-label="Save as preset" :disabled="saveBlocked" @click="dialogOpen = true">
              <Save class="size-3.5" aria-hidden="true" />
            </ElfButton>
          </span>
        </ElfTooltipTrigger>
        <ElfTooltipContent>{{ savedFull ? `Up to ${MAX_FX_PRESETS} presets` : rules.length === 0 ? 'Add a rule first' : 'Save as preset' }}</ElfTooltipContent>
      </ElfTooltip>
      <ElfTooltip v-if="savedMatch">
        <ElfTooltipTrigger as-child>
          <ElfButton variant="outline" size="icon" class="size-8 shrink-0 max-lg:size-10" aria-label="Delete preset" @click="deleteSaved">
            <Trash2 class="size-3.5" aria-hidden="true" />
          </ElfButton>
        </ElfTooltipTrigger>
        <ElfTooltipContent>Delete preset</ElfTooltipContent>
      </ElfTooltip>
      </div>
      <PresetNameDialog v-if="dialogSeen" v-model:open="dialogOpen" title="Save Audio FX preset" confirm="Save" :initial="dialogInitial" @submit="onSaveName" />
    </div>


    <Meters />

    <ElfButton v-if="!activeFx && timelineDuration > 0" variant="outline" size="sm" class="w-full max-lg:h-10" @click="addRegion">
      <Plus class="size-3.5" aria-hidden="true" />
      Add Audio FX region
    </ElfButton>

    <div v-if="activeFx" class="grid gap-2">
      <RuleRow
        v-for="r in rules"
        :key="r.id"
        :rule="r"
        @update="(patch) => updateRule(r.id, patch)"
        @remove="removeRule(r.id)"
      />
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <!-- a span keeps the tooltip reachable while the button is disabled -->
          <span class="block" :tabindex="full ? 0 : undefined">
            <ElfButton variant="outline" size="sm" class="w-full max-lg:h-10" :disabled="full" @click="add">
              <Plus class="size-3.5" aria-hidden="true" />
              Add rule
            </ElfButton>
          </span>
        </ElfTooltipTrigger>
        <ElfTooltipContent>{{ full ? `Up to ${MAX_RULES} rules` : 'Add a rule' }}</ElfTooltipContent>
      </ElfTooltip>
    </div>

    <SliderField v-if="activeFx" v-model="sensitivity" label="Sensitivity" :min="0" :max="100" :default-value="50" />
    <SliderField v-if="activeFx" v-model="smoothing" label="Smoothing" :min="0" :max="100" :default-value="40" />
  </div>
</template>
