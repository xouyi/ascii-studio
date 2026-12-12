<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { ElfButton, ElfLabel, ElfTextarea, toast } from '@xouyi/elfui'
import { ImagePlus, X } from '@lucide/vue'
import SelectField from './SelectField.vue'
import { createQr, qrBytes, qrMaxBytes, type QrMade, type QrParams, type QrStyle } from '../ascii/qr'

// The fields that make a code: text or link, an optional picture and the style. Shared by the create dialog and the QR tab,
// which put their own buttons in the `actions` slot (it sits inside the form, so a submit button submits it).
const draft = defineModel<QrParams>({ required: true })
const props = defineProps<{
  /** The still picture that is open now, offered as the picture. */
  current?: File | null
  fontId: string
}>()
const emit = defineEmits<{ created: [made: QrMade, params: QrParams] }>()

const STYLES = [
  { value: 'blocks', label: 'Blocks' },
  { value: 'ascii', label: 'ASCII' },
]
const busy = ref(false)
const textId = useId()
const fileInput = ref<HTMLInputElement>()

const text = computed({ get: () => draft.value.text, set: (v: string) => (draft.value = { ...draft.value, text: v }) })
const style = computed({ get: () => draft.value.style, set: (v: string) => (draft.value = { ...draft.value, style: v as QrStyle }) })
const picture = computed({ get: () => draft.value.picture, set: (v: QrParams['picture']) => (draft.value = { ...draft.value, picture: v }) })

const bytes = computed(() => qrBytes(text.value))
const max = computed(() => qrMaxBytes(!!picture.value))
const tooLong = computed(() => bytes.value > max.value)
const canCreate = computed(() => text.value.trim().length > 0 && !tooLong.value && !busy.value)

function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  input.value = ''
  if (f) picture.value = { blob: f, name: f.name }
}

async function create() {
  if (!canCreate.value) return
  busy.value = true
  try {
    const params: QrParams = { text: text.value, style: style.value, picture: picture.value }
    const made = await createQr({ text: params.text, style: params.style, picture: params.picture?.blob ?? null, fontId: props.fontId })
    emit('created', made, params)
  } catch (e) {
    toast.error('The QR code could not be made.', { description: e instanceof Error ? e.message : undefined })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="grid gap-4" @submit.prevent="create">
    <div class="grid gap-2">
      <span class="flex items-baseline justify-between gap-2">
        <ElfLabel :for="textId">Text or link</ElfLabel>
        <span class="text-xs tabular-nums" :class="tooLong ? 'text-destructive' : 'text-muted-foreground'">{{ bytes }} / {{ max }}</span>
      </span>
      <ElfTextarea :id="textId" v-model="text" :rows="3" :invalid="tooLong" spellcheck="false" autocomplete="off" />
    </div>
    <div class="grid gap-2">
      <ElfLabel>Picture</ElfLabel>
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <ElfButton type="button" variant="outline" size="sm" class="max-lg:h-10" @click="fileInput?.click()">
          <ImagePlus class="size-4" aria-hidden="true" />
          Choose
        </ElfButton>
        <ElfButton v-if="current && picture?.blob !== current" type="button" variant="outline" size="sm" class="max-lg:h-10" @click="picture = { blob: current, name: current.name }">
          Use current picture
        </ElfButton>
        <span v-if="picture" class="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
          <span class="truncate">{{ picture.name }}</span>
          <ElfButton type="button" variant="ghost" size="icon" class="size-7 shrink-0" aria-label="Remove picture" @click="picture = null">
            <X class="size-4" aria-hidden="true" />
          </ElfButton>
        </span>
      </div>
      <input ref="fileInput" type="file" accept="image/*" class="hidden" aria-label="Choose picture" @change="onFile" />
    </div>
    <SelectField v-model="style" label="Style" :options="STYLES" />
    <slot name="actions" :can-create="canCreate" :busy="busy" />
  </form>
</template>
