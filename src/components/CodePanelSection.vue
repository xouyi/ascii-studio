<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue'
import { ElfInput, ElfLabel, ElfTextarea } from '@xouyi/elfui'
import { CODE_THEMES } from '../ascii/codeThemes'
import { defaultCode, hasParts, MAX_CODE_COLS, MAX_CODE_LINES, MAX_TYPING, TYPING_END } from '../ascii/codePanel'
import type { FrameSource } from '../ascii/source'
import { audioSpec, timelineDuration, transport } from '../composables/useAudioTimeline'
import { clearSelection, setCode } from '../composables/useCodePanel'
import CodeAiRow from './CodeAiRow.vue'
import CodePartsList from './CodePartsList.vue'
import SelectField from './SelectField.vue'
import SliderField from './SliderField.vue'
import SwitchField from './SwitchField.vue'

const props = defineProps<{ source: FrameSource }>()

const spec = computed(() => audioSpec.code ?? defaultCode())
const on = computed({ get: () => spec.value.on, set: (v: boolean) => setCode({ on: v }) })
// A plain photo has no timeline to type along: switching the panel on (by hand, a sample or AI) gives it a length, so it plays and saves as a video.
const PHOTO_SECONDS = 10
watch(() => spec.value.on, (v) => {
  if (v && !props.source.isAnimated && timelineDuration.value <= 0) transport.setStillLength(PHOTO_SECONDS)
}, { immediate: true })
// The parts being edited on the preview belong to this section and this source
watch(() => props.source, clearSelection)
onBeforeUnmount(clearSelection)
const hud = computed({ get: () => spec.value.hud, set: (v: boolean) => setCode({ hud: v }) })
const theme = computed({ get: () => spec.value.theme, set: (v: string) => setCode({ theme: v }) })
const THEMES = CODE_THEMES.map((t) => ({ value: t.id, label: t.label }))
const build = computed({ get: () => spec.value.buildMode, set: (v: string) => setCode({ buildMode: v as 'flow' | 'parts' | 'off' }) })
const BUILDS = [{ value: 'flow', label: 'Flow' }, { value: 'parts', label: 'Parts' }, { value: 'off', label: 'Off' }]
// Parts is chosen but there are none yet: the picture fills as Flow until the AI has written them
const noParts = computed(() => spec.value.buildMode === 'parts' && !hasParts(spec.value))
const height = computed({ get: () => spec.value.height, set: (v: number) => setCode({ height: v }) })
// Typing time: 0 means the code finishes with the video; a time of its own can be shorter (done early) or longer (left unfinished).
const withVideo = computed({ get: () => spec.value.typing === 0, set: (v: boolean) => setCode({ typing: v ? 0 : Math.max(1, Math.round(timelineDuration.value * TYPING_END)) }) })
const typing = computed({ get: () => spec.value.typing, set: (v: number) => setCode({ typing: v }) })
const speed = computed(() => (spec.value.typing > 0 ? Math.round(spec.value.code.trimEnd().length / spec.value.typing) : 0))
const code = computed({ get: () => spec.value.code, set: (v: string) => setCode({ code: v }) })
const onFile = (e: Event) => {
  const input = e.target as HTMLInputElement
  setCode({ file: input.value })
  input.value = spec.value.file
}
</script>

<template>
  <section class="grid min-w-0 grid-cols-1 gap-3 border-t border-border pt-4" aria-labelledby="export-code">
    <h3 id="export-code" class="text-xs font-medium text-muted-foreground">Code panel</h3>
    <SwitchField v-model="on" label="Code panel" />
    <template v-if="on">
      <SelectField v-model="theme" label="Theme" :options="THEMES" />
      <SliderField v-model="height" label="Panel height" :min="20" :max="50" suffix=" %" :default-value="35" />
      <SwitchField v-model="hud" label="HUD" />
    </template>
    <SelectField v-model="build" label="Build" :options="BUILDS" />
    <p v-if="noParts" class="text-xs text-muted-foreground">No parts yet. Generate with AI to get them.</p>
    <SwitchField v-model="withVideo" label="Finish with the video" />
    <SliderField v-if="!withVideo" v-model="typing" label="Typing time" :min="1" :max="MAX_TYPING" :step="1" suffix=" s" :default-value="Math.max(1, Math.round(timelineDuration * TYPING_END))" />
    <p v-if="!withVideo" class="text-xs text-muted-foreground tabular-nums">{{ speed }} characters a second</p>
    <label class="grid gap-2">
      <ElfLabel>File name</ElfLabel>
      <ElfInput class="max-lg:h-10" :model-value="spec.file" maxlength="40" spellcheck="false" aria-label="File name" @change="onFile" />
    </label>
    <ElfTextarea v-model="code" :rows="8" class="font-mono text-xs" spellcheck="false" :aria-label="`Code (up to ${MAX_CODE_LINES} lines of ${MAX_CODE_COLS} characters)`" />
    <CodeAiRow :source="source" />
    <CodePartsList />
  </section>
</template>
