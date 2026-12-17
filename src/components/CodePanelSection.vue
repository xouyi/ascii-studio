<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElfButton, ElfCollapsible, ElfCollapsibleContent, ElfCollapsibleTrigger, ElfDropdownMenu, ElfDropdownMenuContent, ElfDropdownMenuItem, ElfDropdownMenuTrigger, ElfInput, ElfLabel, ElfSpinner, ElfTextarea } from '@xouyi/elfui'
import { ChevronDown, ChevronRight } from '@lucide/vue'
import { CODE_THEMES } from '../ascii/codeThemes'
import { defaultCode, MAX_CODE_COLS, MAX_CODE_LINES, MAX_TYPING, TYPING_END } from '../ascii/codePanel'
import { MODEL_OPTIONS, type AiProvider } from '../ascii/codeGen'
import { CODE_SAMPLES } from '../ascii/codeSamples'
import type { FrameSource } from '../ascii/source'
import { audioSpec, timelineDuration, transport } from '../composables/useAudioTimeline'
import { aiConfig, cancelGenerate, generate, generating, setCode } from '../composables/useCodePanel'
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
const hud = computed({ get: () => spec.value.hud, set: (v: boolean) => setCode({ hud: v }) })
const theme = computed({ get: () => spec.value.theme, set: (v: string) => setCode({ theme: v }) })
const THEMES = CODE_THEMES.map((t) => ({ value: t.id, label: t.label }))
const build = computed({ get: () => spec.value.buildMode !== 'off', set: (v: boolean) => setCode({ buildMode: v ? 'flow' : 'off' }) })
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

const PROVIDERS = [{ value: 'anthropic', label: 'Claude' }, { value: 'openai', label: 'OpenAI' }]
const provider = computed({ get: () => aiConfig.value.provider, set: (v: string) => { aiConfig.value.provider = v as AiProvider } })
// Key and model are stored per provider, so one provider's key is never shown or sent for the other
const model = computed({ get: () => aiConfig.value.models[aiConfig.value.provider], set: (v: string) => { aiConfig.value.models[aiConfig.value.provider] = v } })
// The model is picked from the provider's list; "Custom" shows a field to type any other name.
const CUSTOM = 'custom'
const listed = () => MODEL_OPTIONS[aiConfig.value.provider].some((o) => o.value === model.value)
const customModel = ref(!listed())
watch(provider, () => (customModel.value = !listed()))
const modelOptions = computed(() => [...MODEL_OPTIONS[aiConfig.value.provider], { value: CUSTOM, label: 'Custom…' }])
const modelChoice = computed({
  get: () => (customModel.value ? CUSTOM : model.value),
  set: (v: string) => {
    customModel.value = v === CUSTOM
    if (v !== CUSTOM) model.value = v
  },
})
const apiKey = computed({ get: () => aiConfig.value.keys[aiConfig.value.provider], set: (v: string) => { aiConfig.value.keys[aiConfig.value.provider] = v } })
const aiOpen = ref(false)

/** The ORIGINAL picture at the playhead (not the ASCII art), at most 512 px on its long side, as JPEG base64 without the data: prefix. */
async function frame(): Promise<string> {
  const s = props.source
  const k = Math.min(1, 512 / Math.max(s.width, s.height))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(s.width * k))
  c.height = Math.max(1, Math.round(s.height * k))
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  s.draw(ctx, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.7).split(',')[1] ?? ''
}
</script>

<template>
  <section class="grid min-w-0 grid-cols-1 gap-3 border-t border-border pt-4" aria-labelledby="export-code">
    <h3 id="export-code" class="text-xs font-medium text-muted-foreground">Code panel</h3>
    <SwitchField v-model="on" label="Code panel" />
    <label class="grid gap-2">
      <ElfLabel>File name</ElfLabel>
      <ElfInput class="max-lg:h-10" :model-value="spec.file" maxlength="40" spellcheck="false" aria-label="File name" @change="onFile" />
    </label>
    <SliderField v-if="on" v-model="height" label="Panel height" :min="20" :max="50" suffix=" %" :default-value="35" />
    <SelectField v-if="on" v-model="theme" label="Theme" :options="THEMES" />
    <SwitchField v-model="hud" label="HUD" />
    <SwitchField v-model="build" label="Build the picture" />
    <SwitchField v-model="withVideo" label="Finish with the video" />
    <SliderField v-if="!withVideo" v-model="typing" label="Typing time" :min="1" :max="MAX_TYPING" :step="1" suffix=" s" :default-value="Math.max(1, Math.round(timelineDuration * TYPING_END))" />
    <p v-if="!withVideo" class="text-xs text-muted-foreground tabular-nums">{{ speed }} characters a second</p>
    <ElfTextarea v-model="code" :rows="8" class="font-mono text-xs" spellcheck="false" :aria-label="`Code (up to ${MAX_CODE_LINES} lines of ${MAX_CODE_COLS} characters)`" />
    <p v-if="spec.sections.length" class="flex items-center justify-between text-xs text-muted-foreground">
      {{ spec.sections.length }} parts follow the code
      <button type="button" class="cursor-pointer underline outline-none focus-visible:ring-2 focus-visible:ring-ring" @click="setCode({ sections: [] })">Clear</button>
    </p>
    <div class="grid min-w-0 grid-cols-2 gap-2">
      <ElfButton v-if="generating" variant="outline" class="min-w-0 max-lg:h-10" @click="cancelGenerate"><ElfSpinner size="sm" label="Writing code" />Cancel</ElfButton>
      <ElfButton v-else variant="outline" class="min-w-0 max-lg:h-10" @click="generate(frame)">Generate with AI</ElfButton>
      <ElfDropdownMenu>
        <ElfDropdownMenuTrigger as-child>
          <ElfButton variant="outline" class="min-w-0 max-lg:h-10">
            Use a sample
            <ChevronDown class="size-3.5" aria-hidden="true" />
          </ElfButton>
        </ElfDropdownMenuTrigger>
        <ElfDropdownMenuContent align="end">
          <ElfDropdownMenuItem v-for="s in CODE_SAMPLES" :key="s.file" @select="setCode({ file: s.file, code: s.code, sections: [], on: true })">{{ s.label }}</ElfDropdownMenuItem>
        </ElfDropdownMenuContent>
      </ElfDropdownMenu>
    </div>
    <ElfCollapsible v-model:open="aiOpen">
      <ElfCollapsibleTrigger class="flex min-h-9 max-lg:min-h-10 w-full cursor-pointer items-center gap-1.5 rounded-md text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRight class="size-4 shrink-0 text-muted-foreground transition-transform" :class="aiOpen ? 'rotate-90' : ''" aria-hidden="true" />
        AI settings
      </ElfCollapsibleTrigger>
      <ElfCollapsibleContent>
        <div class="grid gap-3 pt-2">
          <SelectField v-model="provider" label="Provider" :options="PROVIDERS" />
          <SelectField v-model="modelChoice" label="Model" :options="modelOptions" />
          <ElfInput v-if="customModel" v-model="model" class="max-lg:h-10" maxlength="300" spellcheck="false" autocomplete="off" aria-label="Model name" placeholder="Model name" />
          <label class="grid gap-2">
            <ElfLabel>API key</ElfLabel>
            <ElfInput v-model="apiKey" type="password" class="max-lg:h-10" maxlength="300" autocomplete="off" spellcheck="false" aria-label="API key" />
          </label>
          <p class="text-xs text-muted-foreground">Your key stays in this browser. Generating sends one small frame of your picture to the provider you chose.</p>
        </div>
      </ElfCollapsibleContent>
    </ElfCollapsible>
  </section>
</template>
