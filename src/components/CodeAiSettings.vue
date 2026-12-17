<script setup lang="ts">
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { ElfInput, ElfLabel } from '@xouyi/elfui'
import { MODEL_OPTIONS, type AiProvider } from '../ascii/codeGen'
import type { FrameSource } from '../ascii/source'
import { transport } from '../composables/useAudioTimeline'
import { aiConfig } from '../composables/useCodePanel'
import { codeFrame } from './codeFrame'
import SelectField from './SelectField.vue'
import SwitchField from './SwitchField.vue'

const props = defineProps<{ source: FrameSource; open: boolean }>()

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
const parts = computed({ get: () => aiConfig.value.parts, set: (v: boolean) => { aiConfig.value.parts = v } })

// A small copy of exactly the frame that will be sent; redrawn when the group opens, the Parts switch or the source changes, not while playing.
const preview = ref<HTMLCanvasElement>()
function draw() {
  const c = preview.value
  if (!c || !props.open) return
  const f = codeFrame(props.source, parts.value)
  c.width = 160
  c.height = Math.max(1, Math.round((160 * f.height) / f.width))
  c.getContext('2d')?.drawImage(f, 0, 0, c.width, c.height)
}
watch(() => [props.open, parts.value, props.source] as const, () => requestAnimationFrame(draw))
onMounted(() => requestAnimationFrame(draw))
// The playhead moved by hand: the frame to send is another one
let timer = 0
watch(transport.time, () => { if (!transport.playing.value) { clearTimeout(timer); timer = window.setTimeout(draw, 150) } })
onBeforeUnmount(() => clearTimeout(timer))

const root = ref<HTMLElement>()
defineExpose({ focusKey: () => root.value?.querySelector<HTMLInputElement>('input[type=password]')?.focus() })
</script>

<template>
  <div ref="root" class="grid gap-3 pt-2">
    <SelectField v-model="provider" label="Provider" :options="PROVIDERS" />
    <SelectField v-model="modelChoice" label="Model" :options="modelOptions" />
    <ElfInput v-if="customModel" v-model="model" class="max-lg:h-10" maxlength="300" spellcheck="false" autocomplete="off" aria-label="Model name" placeholder="Model name" />
    <label class="grid gap-2">
      <ElfLabel>API key</ElfLabel>
      <ElfInput v-model="apiKey" type="password" class="max-lg:h-10" maxlength="300" autocomplete="off" spellcheck="false" aria-label="API key" />
    </label>
    <SwitchField v-model="parts" label="Ask for parts of the picture" />
    <canvas ref="preview" class="w-40 rounded-md border border-border" role="img" aria-label="The frame that will be sent" />
    <p class="text-xs text-muted-foreground">Your key stays in this browser. Generating sends one small frame of your picture to the provider you chose.</p>
  </div>
</template>
