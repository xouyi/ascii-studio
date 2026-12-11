<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import {
  ElfButton, ElfDialog, ElfDialogClose, ElfDialogContent, ElfDialogDescription, ElfDialogFooter, ElfDialogHeader, ElfDialogTitle,
  ElfInput, ElfLabel,
} from '@xouyi/elfui'
import { MAX_NAME } from '../ascii/userPresets'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ title: string; confirm: string; initial: string }>()
const emit = defineEmits<{ submit: [name: string] }>()

const name = ref('')
const inputId = useId()

watch(open, (v) => {
  if (v) name.value = props.initial
})

function focusInput(e: Event) {
  e.preventDefault()
  const el = document.getElementById(inputId) as HTMLInputElement | null
  el?.focus()
  el?.select()
}

function submit() {
  const v = name.value.trim()
  if (!v) return
  open.value = false
  emit('submit', v)
}
</script>

<template>
  <ElfDialog v-model:open="open">
    <ElfDialogContent class="grid-cols-[minmax(0,1fr)] overflow-x-hidden sm:max-w-sm" @open-auto-focus="focusInput">
      <ElfDialogHeader>
        <ElfDialogTitle>{{ title }}</ElfDialogTitle>
        <ElfDialogDescription class="sr-only">Enter a name for the preset.</ElfDialogDescription>
      </ElfDialogHeader>
      <form class="grid gap-4" @submit.prevent="submit">
        <div class="grid gap-2">
          <ElfLabel :for="inputId">Name</ElfLabel>
          <ElfInput :id="inputId" v-model="name" :maxlength="MAX_NAME" autocomplete="off" spellcheck="false" />
        </div>
        <ElfDialogFooter>
          <ElfDialogClose as-child>
            <ElfButton type="button" variant="outline">Cancel</ElfButton>
          </ElfDialogClose>
          <ElfButton type="submit" :disabled="!name.trim()">{{ confirm }}</ElfButton>
        </ElfDialogFooter>
      </form>
    </ElfDialogContent>
  </ElfDialog>
</template>
